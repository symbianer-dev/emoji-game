//  Small wrapper around localStorage. Access throws in Safari private mode and
//  wherever storage is disabled by policy, so every call is guarded — the game
//  must stay playable even when nothing can be saved.

const HIGHSCORE_KEY = 'emoji-match.highscore';

export function loadHighscore ()
{
    try
    {
        const stored = window.localStorage.getItem(HIGHSCORE_KEY);
        const value = parseInt(stored, 10);

        return Number.isFinite(value) && value > 0 ? value : 0;
    }
    catch (error)
    {
        return 0;
    }
}

export function saveHighscore (score)
{
    try
    {
        window.localStorage.setItem(HIGHSCORE_KEY, String(score));

        return true;
    }
    catch (error)
    {
        return false;
    }
}
