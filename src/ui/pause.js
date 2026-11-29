// In-flight pause menu (Options / Esc / P). Console style, pad + keyboard + mouse.
import { GLYPH, UiSound, MenuInput, el } from './kit.js';

export class PauseMenu {
  constructor({ title, onResume, onRestart, onToggleControls, onQuit, controlsLabel, sound }) {
    this.cb = { onResume, onRestart, onToggleControls, onQuit };
    this.controlsLabel = controlsLabel;
    this.sound = sound || new UiSound();
    this.isOpen = false;
    this.idx = 0;
    this.node = el(`
      <div id="ps-pause" class="ps-layer">
        <div class="ps-pause-panel">
          <h2>Paused</h2>
          <div class="ps-pause-sub">${title}</div>
          <div class="ps-menu"></div>
        </div>
        <footer class="ps-hints"><span class="ps-hint">${GLYPH.cross} Select</span><span class="ps-hint">${GLYPH.circle} Resume</span></footer>
      </div>`);
    document.body.appendChild(this.node);
    this.items = [
      { label: 'Resume', run: () => this.close() },
      { label: 'Restart sortie', run: () => { this.close(); this.cb.onRestart(); } },
      { label: 'Flight controls', value: () => this.controlsLabel(), run: () => { this.cb.onToggleControls(); this.render(); } },
      { label: 'Quit to Home', run: () => this.cb.onQuit() },
    ];
    this.buttons = this.items.map((it, i) => {
      const b = el('<button class="ps-menu-item"></button>');
      b.addEventListener('pointerenter', () => { this.idx = i; this.render(); });
      b.addEventListener('click', () => { this.idx = i; this.select(); });
      this.node.querySelector('.ps-menu').appendChild(b);
      return b;
    });
    this.menu = new MenuInput((a) => this.action(a));
    this.menu.active = false;
    this.render();
  }

  render() {
    this.items.forEach((it, i) => {
      this.buttons[i].innerHTML = `<span>${it.label}</span>${it.value ? `<small>${it.value()}</small>` : ''}`;
      this.buttons[i].classList.toggle('focus', i === this.idx);
    });
  }

  open() {
    if (this.isOpen) return;
    this.isOpen = true;
    this.idx = 0;
    this.render();
    this.node.classList.add('on');
    this.sound.confirm();
    // ignore the Options press that opened us
    setTimeout(() => { if (this.isOpen) this.menu.active = true; }, 180);
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.menu.active = false;
    this.node.classList.remove('on');
    this.sound.back();
    this.cb.onResume();
  }

  select() {
    this.sound.confirm();
    this.items[this.idx].run();
  }

  action(a) {
    if (!this.isOpen) return;
    if (a === 'up' || a === 'down') {
      this.idx = (this.idx + (a === 'down' ? 1 : -1) + this.items.length) % this.items.length;
      this.sound.move();
      this.render();
    } else if (a === 'confirm') this.select();
    else if (a === 'back' || a === 'option') this.close();
  }
}
