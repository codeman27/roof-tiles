const LEVELS = [
  null,
  { duration: 1300, banner: 0, titles: [] },
  { duration: 2600, banner: 2200, titles: ["Tile-rific!", "Letter perfect!", "Spell-tacular!"] },
  { duration: 5200, banner: 4400, titles: ["Word-derful!", "Un-word-ly!", "Raise the roof!"] }
];
const WARM = ["#ffe2a8", "#f5cd8e", "#f0b86a", "#fffaf0"];
const FESTIVE = ["#f0b86a", "#ff8f5c", "#8fd19a", "#7fd3c4", "#ffd9e0", "#fff3c9", "#9ec5ff"];
const ROCKETS = 16;

let stopCurrent = null;

export function celebrationLevel(score) {
  if (score >= 45) return 3;
  if (score >= 30) return 2;
  return score >= 15 ? 1 : 0;
}

const between = (min, max) => min + Math.random() * (max - min);
const pick = values => values[Math.floor(Math.random() * values.length)];

function spark(x, y, speed, colors, options = {}) {
  const angle = Math.random() * Math.PI * 2;
  return {
    x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
    age: 0, life: between(.6, 1.1), size: between(1.5, 3), color: pick(colors),
    gravity: 160, drag: 1.8, shape: "spark", ...options
  };
}

function confetti(x, y, spread) {
  return spark(x, y, 0, FESTIVE, {
    vx: between(-spread, spread), vy: between(-620, -260), life: between(1.4, 2.3), size: between(5, 9),
    gravity: 620, drag: 1.1, shape: "confetti", angle: between(0, Math.PI), spin: between(-9, 9)
  });
}

// Each cue is [seconds from the start, function returning new particles].
function cuesFor(level, origins, width, height) {
  const fromTiles = count => origins.flatMap(({ x, y }) =>
    Array.from({ length: count }, () => spark(x, y, between(40, 190), WARM)));
  if (level === 1) return [[0, () => fromTiles(9)]];
  const tileConfetti = count => origins.flatMap(({ x, y }) =>
    Array.from({ length: count }, () => confetti(x, y, 260)));
  if (level === 2) return [[0, () => [...fromTiles(12), ...tileConfetti(12)]], [.35, () => tileConfetti(6)]];

  const cues = [[0, () => [...fromTiles(14), ...tileConfetti(14)]]];
  for (let i = 0; i < ROCKETS; i++) {
    const launch = i * .2 + between(0, .1);
    const x = width * between(.12, .88);
    const y = height * between(.12, .5);
    const flight = between(.45, .65);
    const colors = [pick(FESTIVE), pick(FESTIVE), "#fffaf0"];
    cues.push([launch, () => [{
      x, y: height, vx: 0, vy: (y - height) / flight, age: 0, life: flight, size: 2.5,
      color: "#ffe2a8", gravity: 0, drag: 0, shape: "spark"
    }]]);
    cues.push([launch + flight, () => Array.from({ length: 64 }, (_, index) =>
      spark(x, y, index % 3 ? between(210, 300) : between(60, 170), colors, { life: between(.9, 1.6), gravity: 130 }))]);
  }
  for (const at of [.8, 1.9, 3]) {
    cues.push([at, () => [0, width].flatMap(x => Array.from({ length: 26 }, () => {
      const piece = confetti(x, height * .75, 0);
      piece.vx = (x ? -1 : 1) * between(120, 620);
      return piece;
    }))]);
  }
  return cues.sort((a, b) => a[0] - b[0]);
}

function drawParticle(context, particle) {
  context.globalAlpha = Math.min(1, (1 - particle.age / particle.life) * 1.6);
  if (particle.shape === "confetti") {
    context.save();
    context.translate(particle.x, particle.y);
    context.rotate(particle.angle);
    context.fillStyle = particle.color;
    context.fillRect(-particle.size / 2, -particle.size / 4, particle.size, particle.size / 2);
    context.restore();
    return;
  }
  context.strokeStyle = particle.color;
  context.lineWidth = particle.size;
  context.beginPath();
  context.moveTo(particle.x - particle.vx * .035, particle.y - particle.vy * .035);
  context.lineTo(particle.x, particle.y);
  context.stroke();
}

export function stopCelebration() {
  stopCurrent?.();
}

export function celebrate(level, { origins = [], score, still = false } = {}) {
  stopCelebration();
  const settings = LEVELS[level];
  if (!settings) return;
  const layer = document.createElement("div");
  layer.className = "celebration";
  layer.setAttribute("aria-hidden", "true");
  if (settings.banner) {
    const banner = document.createElement("div");
    banner.className = `celebration-banner level-${level}`;
    banner.style.setProperty("--banner-time", `${settings.banner}ms`);
    const title = document.createElement("strong");
    title.textContent = pick(settings.titles);
    const points = document.createElement("span");
    points.textContent = `+${score} points`;
    banner.append(title, points);
    layer.append(banner);
  }
  document.body.append(layer);

  let frame = 0;
  const timer = setTimeout(stop, still ? settings.banner : settings.duration);
  function stop() {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    layer.remove();
    if (stopCurrent === stop) stopCurrent = null;
  }
  stopCurrent = stop;
  if (still) return;

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return;
  const width = innerWidth;
  const height = innerHeight;
  const ratio = Math.min(2, devicePixelRatio || 1);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  context.scale(ratio, ratio);
  context.lineCap = "round";
  layer.prepend(canvas);

  const cues = cuesFor(level, origins, width, height);
  let particles = [];
  let elapsed = 0;
  let previous = performance.now();
  const step = now => {
    const dt = Math.min(.04, Math.max(0, (now - previous) / 1000));
    previous = now;
    elapsed += dt;
    while (cues.length && cues[0][0] <= elapsed) particles.push(...cues.shift()[1]());
    context.clearRect(0, 0, width, height);
    particles = particles.filter(particle => (particle.age += dt) < particle.life);
    for (const particle of particles) {
      const slow = Math.exp(-particle.drag * dt);
      particle.vx *= slow;
      particle.vy = particle.vy * slow + particle.gravity * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      if (particle.shape === "confetti") particle.angle += particle.spin * dt;
      drawParticle(context, particle);
    }
    if (particles.length || cues.length) frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
}
