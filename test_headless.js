//  Headless smoke test. Starts its own static server and drives a real round in
//  Chromium, so `npm test` runs unattended with no other terminal open.
//
//  Covers: clean boot (no console/page errors, no failed requests), the grid
//  renders, the clock does not start until the player taps, matching a pair
//  scores a point, and the high score survives a reload.

const puppeteer = require('puppeteer');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 8123;
const ROOT = __dirname;

const MIME = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.json': 'application/json',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4'
};

//  Puppeteer's own Chromium download is skipped in this image; use the one
//  that ships with the container.
const CHROME = '/opt/pw-browsers/chromium';

function startServer ()
{
    const server = http.createServer((req, res) => {

        const urlPath = decodeURIComponent(req.url.split('?')[0]);
        const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
        const filePath = path.join(ROOT, rel);

        //  Refuse anything that escapes the project directory
        if (!filePath.startsWith(ROOT))
        {
            res.writeHead(403).end('Forbidden');
            return;
        }

        fs.readFile(filePath, (err, data) => {

            if (err)
            {
                res.writeHead(404).end('Not found');
                return;
            }

            res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
            res.end(data);

        });

    });

    return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => resolve(server)));
}

const failures = [];

function check (label, condition, detail)
{
    if (condition)
    {
        console.log(`  PASS  ${label}`);
    }
    else
    {
        console.log(`  FAIL  ${label}${detail ? ' — ' + detail : ''}`);
        failures.push(label);
    }
}

//  Reads the live scene rather than scraping pixels. Deliberately uses only
//  state the game already has — no test-only hooks in the game code — and finds
//  the pair by scanning the rendered frames for the duplicate, which is exactly
//  the job the player is doing.
const sceneState = () => {

    const scene = window.game.scene.getScene('MainGame');
    const children = scene.emojis.getChildren();

    const byFrame = {};

    children.forEach((child, index) => {
        (byFrame[child.frame.name] = byFrame[child.frame.name] || []).push(index);
    });

    const duplicate = Object.values(byFrame).find(list => list.length === 2) || [];

    return {
        total: children.length,
        ready: children.every(child => child.scale >= 0.99),
        score: scene.score,
        timerRunning: Boolean(scene.timer),
        promptVisible: Boolean(scene.startPrompt && scene.startPrompt.active),
        selected: scene.selectedEmoji !== null,
        pair: duplicate.map(index => ({ x: children[index].x, y: children[index].y }))
    };
};

//  Static check for the iOS audio fallback. It cannot be verified by playing it
//  here — Chromium decodes Ogg happily, so dropping the .m4a changes nothing in
//  this browser. Only Safari would catch it at runtime. So instead: assert both
//  formats are still declared and that each .m4a is a real MP4 container.
function checkAudioFallback ()
{
    const preloader = fs.readFileSync(path.join(ROOT, 'Preloader.js'), 'utf8');

    [ 'music', 'countdown', 'match' ].forEach((sound) => {

        const declaresBoth = preloader.includes(`sounds/${sound}.ogg`) && preloader.includes(`sounds/${sound}.m4a`);

        check(`${sound} declares both .ogg and .m4a`, declaresBoth);

        const file = path.join(ROOT, 'assets/games/emoji-match/sounds', `${sound}.m4a`);

        if (!fs.existsSync(file))
        {
            check(`${sound}.m4a exists and is an MP4 container`, false, 'file is missing');
            return;
        }

        //  Bytes 4-8 of an MP4/M4A are the 'ftyp' box type
        const header = fs.readFileSync(file).subarray(4, 8).toString('latin1');

        check(`${sound}.m4a exists and is an MP4 container`, header === 'ftyp', `header was "${header}"`);

    });
}

(async () => {

    checkAudioFallback();

    const server = await startServer();

    const browser = await puppeteer.launch({
        executablePath: CHROME,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            //  Keeps Phaser's sound system from locking behind a gesture, so the
            //  Preloader advances on its own
            '--autoplay-policy=no-user-gesture-required'
        ]
    });

    const page = await browser.newPage();

    await page.setViewport({ width: 800, height: 600 });

    const failedRequests = [];
    const badResponses = [];
    const consoleErrors = [];
    const pageErrors = [];

    page.on('requestfailed', req => failedRequests.push(`${req.url()} (${req.failure() ? req.failure().errorText : 'unknown'})`));
    page.on('response', res => { if (res.status() >= 400) badResponses.push(`${res.url()} → ${res.status()}`); });
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', err => pageErrors.push(err.toString()));

    try
    {
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });

        //  --- Boot ------------------------------------------------------

        await page.waitForFunction(
            () => window.game && window.game.scene.isActive('MainMenu'),
            { timeout: 20000, polling: 100 }
        );

        check('reaches the main menu', true);

        //  Menu → game
        await page.mouse.click(400, 300);

        await page.waitForFunction(
            () => window.game && window.game.scene.isActive('MainGame'),
            { timeout: 20000, polling: 100 }
        );

        //  Emojis tween in from scale 0; wait until they are full size or the
        //  clicks below land on a degenerate hit area
        await page.waitForFunction(
            () => {
                const scene = window.game.scene.getScene('MainGame');
                return scene.emojis && scene.emojis.getChildren().every(child => child.scale >= 0.99);
            },
            { timeout: 20000, polling: 100 }
        );

        check('builds a full 16-emoji grid', (await page.evaluate(sceneState)).total === 16);

        //  --- The clock waits for the player ----------------------------

        const beforeStart = await page.evaluate(sceneState);

        check('shows a start prompt', beforeStart.promptVisible);
        check('clock is not running before the first tap', !beforeStart.timerRunning);

        //  --- Start, then match the pair --------------------------------

        //  Deliberately tap *on* an emoji: that is what a player does, and it is
        //  the case where starting and selecting used to happen on one tap
        await page.mouse.click(beforeStart.pair[0].x, beforeStart.pair[0].y);

        await page.waitForFunction(
            () => Boolean(window.game.scene.getScene('MainGame').timer),
            { timeout: 5000, polling: 50 }
        );

        const started = await page.evaluate(sceneState);

        check('tapping starts the clock', started.timerRunning);
        check('the starting tap does not select an emoji', started.selected === false);
        check('score starts at zero', started.score === 0);

        const { pair } = started;

        await page.mouse.click(pair[0].x, pair[0].y);
        await page.mouse.click(pair[1].x, pair[1].y);

        await page.waitForFunction(
            () => window.game.scene.getScene('MainGame').score >= 1,
            { timeout: 10000, polling: 50 }
        ).catch(() => {});

        const afterMatch = await page.evaluate(sceneState);

        check('matching the pair scores a point', afterMatch.score === 1, `score was ${afterMatch.score}`);

        //  Wait for the next board before driving the guard check below
        await page.waitForFunction(
            () => window.game.scene.getScene('MainGame').emojis.getChildren().every(child => child.scale >= 0.99),
            { timeout: 20000, polling: 100 }
        );

        //  The window between a match and the next grid: taps must be dropped,
        //  or a selection made against the outgoing board survives into the new
        //  one. Driven through selectEmoji directly because the window is only a
        //  few hundred ms — and note it must make a *real* match, so that it is
        //  the game setting the lock rather than the test.
        const guard = await page.evaluate(() => {

            const scene = window.game.scene.getScene('MainGame');
            const children = scene.emojis.getChildren();

            const byFrame = {};

            children.forEach((child, index) => {
                (byFrame[child.frame.name] = byFrame[child.frame.name] || []).push(index);
            });

            const [ first, second ] = Object.values(byFrame).find(list => list.length === 2);

            scene.selectEmoji(null, children[first]);
            scene.selectEmoji(null, children[second]);

            //  The match has landed and its animation is now running
            const lockedByMatch = scene.matched === true;

            const selectionBefore = scene.selectedEmoji;

            scene.selectEmoji(null, children[(second + 1) % children.length]);

            return { lockedByMatch, ignoredMidAnimation: scene.selectedEmoji === selectionBefore };
        });

        check('a match locks input while it animates', guard.lockedByMatch);
        check('taps are ignored while a match is animating', guard.ignoredMidAnimation);

        //  --- High score persistence ------------------------------------

        //  Save path: end a run with a score and check it is written out
        await page.evaluate(() => {
            const scene = window.game.scene.getScene('MainGame');
            scene.score = 9;
            scene.gameOver();
        });

        const stored = await page.evaluate(() => window.localStorage.getItem('emoji-match.highscore'));

        check('high score is written to localStorage', stored === '9', `stored value was ${stored}`);

        //  Load path: it should still be there after a full reload
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });

        await page.waitForFunction(
            () => window.game && window.game.registry.get('highscore') !== undefined && window.game.scene.isActive('MainMenu'),
            { timeout: 20000, polling: 100 }
        );

        const restored = await page.evaluate(() => window.game.registry.get('highscore'));

        check('high score survives a reload', restored === 9, `registry held ${restored}`);

        await page.screenshot({ path: 'test-screenshot.png' });
    }
    catch (e)
    {
        check('test run completed without throwing', false, e.toString());
    }

    //  --- Clean boot ----------------------------------------------------

    check('no failed requests', failedRequests.length === 0, failedRequests.join(', '));
    check('no 4xx/5xx responses', badResponses.length === 0, badResponses.join(', '));
    check('no page errors', pageErrors.length === 0, pageErrors.join(', '));
    check('no console errors', consoleErrors.length === 0, consoleErrors.join(', '));

    await browser.close();
    server.close();

    if (failures.length > 0)
    {
        console.log(`\n${failures.length} check(s) failed:\n  - ${failures.join('\n  - ')}`);
        process.exit(1);
    }

    console.log('\nAll checks passed.');
    process.exit(0);

})();
