export class TouchFlight {
  constructor() {
    this.axes = null;
    this.lever = null;
    this.held = new Set();
    this.edges = new Set();
    const root = document.createElement('div');
    root.className = 'touch-flight';
    root.hidden = true;
    root.innerHTML = '<div class="touch-stick" aria-label="Flight stick"></div>' +
      '<div class="touch-power"><label hidden>Throttle <input type="range" min="0" max="100" value="80"></label></div>' +
      '<div class="touch-actions"></div><div class="touch-view"></div>';
    this.root = root;
    this.leverLabel = root.querySelector('label');
    const slider = this.leverLabel.querySelector('input');
    slider.oninput = () => { this.lever = slider.valueAsNumber / 100; };
    const stick = root.querySelector('.touch-stick');
    let x = 0, y = 0, owner = null;
    stick.onpointerdown = e => {
      if (owner !== null) return;
      owner = e.pointerId;
      stick.setPointerCapture(owner);
      x = e.clientX; y = e.clientY; this.axes = [0, 0];
      stick.style.setProperty('--sx', (x-stick.getBoundingClientRect().left)+'px');
      stick.style.setProperty('--sy', (y-stick.getBoundingClientRect().top)+'px');
      stick.classList.add('active');
    };
    stick.onpointermove = e => {
      if (e.pointerId !== owner) return;
      const dx=e.clientX-x, dy=e.clientY-y, radius=Math.max(50,Math.hypot(dx,dy));
      this.axes = [dx/radius, dy/radius];
      stick.style.setProperty('--dx', (28*this.axes[0])+'px');
      stick.style.setProperty('--dy', (28*this.axes[1])+'px');
    };
    const releaseStick = () => {
      owner=null; this.axes=null; stick.classList.remove('active');
      stick.style.setProperty('--dx','0px'); stick.style.setProperty('--dy','0px');
    };
    stick.onlostpointercapture = releaseStick;
    this.clear = () => { releaseStick(); this.held.clear(); this.edges.clear(); };
    for (const [area, action, label] of [
      ['power','boost','Boost'], ['power','brake','Brake'], ['actions','fire','Gun'],
      ['actions','secondary','Bomb'], ['view','camera','View'], ['view','pause','Pause'],
    ]) {
      const button=document.createElement('button');
      button.textContent=label;
      root.querySelector('.touch-'+area).append(button);
      button.onpointerdown=e=>{
        button.setPointerCapture(e.pointerId);
        this.held.add(action); this.edges.add(action);
      };
      button.onlostpointercapture=()=>this.held.delete(action);
    }
    document.body.append(root);
  }

  show(visible) {
    this.root.hidden = !visible;
    if (!visible) this.clear();
  }

  apply(input, pressed, expert) {
    this.leverLabel.hidden = !expert;
    if (!expert && this.lever !== null) {
      this.lever = null;
      this.leverLabel.querySelector('input').value = 80;
    }
    if (this.axes) [input.roll,input.pitch]=this.axes;
    if (this.held.has('boost')) input.accelerate = 1;
    if (this.held.has('brake')) input.airbrake = 1;
    if (this.lever !== null && !input.accelerate && !input.airbrake) input.lever = this.lever;
    input.fire ||= this.held.has('fire') || this.edges.has('fire');
    input.dropBomb ||= this.edges.has('secondary');
    if (this.edges.has('camera')) pressed.add('KeyC');
    if (this.edges.has('pause')) pressed.add('Escape');
    this.edges.clear();
  }
}
