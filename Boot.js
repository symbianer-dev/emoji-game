import { loadHighscore } from './storage.js';

export default class Boot extends Phaser.Scene
{
    constructor ()
    {
        super('Boot');
    }

    create ()
    {
        //  The registry stays the in-memory source of truth for the rest of the
        //  game; localStorage just seeds it and receives new bests
        this.registry.set('highscore', loadHighscore());

        this.scene.start('Preloader');
    }
}