async function verifyZoom(p, assert) {
  const wave = p.locator('#songWave');
  await wave.waitFor({ state: 'visible' });

  const st = () => p.evaluate(() => ({
    left: clipLeft, span: clipSpan,
    a: selectionStart, b: selectionEnd,
    len: song.length, rate: song.sampleRate || rate
  }));
  const box = async () => {
    const b = await wave.boundingBox();
    assert.ok(b && b.width > 50 && b.height > 30, 'waveform canvas size');
    return b;
  };
  const xOf = (s, v, b) => b.x + (s - v.left) / v.span * b.width;
  const sOf = (x, v, b) => v.left + (x - b.x) / b.width * v.span;
  const px = (v, b) => v.span / b.width;
  const near = (a, b, tol, msg) =>
    assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (tol ${tol})`);
  const sameSel = (u, v, msg) => {
    assert.strictEqual(u.a, v.a, `${msg}: selectionStart changed`);
    assert.strictEqual(u.b, v.b, `${msg}: selectionEnd changed`);
  };
  const inBounds = (v, msg) => {
    assert.ok(v.span > 0 && v.span <= v.len + 1e-6, `${msg}: span range`);
    assert.ok(v.left >= -1e-6, `${msg}: left >= 0`);
    assert.ok(v.left + v.span <= v.len + 1e-6, `${msg}: right <= len`);
  };
  const drag = async (x0, y0, x1, y1, shift = false) => {
    await p.mouse.move(x0, y0);
    if (shift) await p.keyboard.down('Shift');
    await p.mouse.down();
    await p.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 4 });
    await p.mouse.move(x1, y1, { steps: 6 });
    await p.mouse.up();
    if (shift) await p.keyboard.up('Shift');
    await p.waitForTimeout(50);
  };

  // --- 初始状态 ---
  let s0 = await st();
  near(s0.len / s0.rate, 177, 0.6, 'song duration');
  near(s0.a / s0.rate, 92.1, 0.02, 'initial selectionStart');
  near(s0.b / s0.rate, 112.1, 0.02, 'initial selectionEnd');
  inBounds(s0, 'initial');
  const sel0 = { a: s0.a, b: s0.b };

  // --- 回全曲 ---
  await p.click('#clipReset');
  await p.waitForTimeout(50);
  let v = await st();
  near(v.left, 0, 1, 'reset left');
  near(v.span, v.len, 1, 'reset span');
  sameSel(v, sel0, 'reset');

  // --- 指针滚轮缩放：指针下采样点不漂 ---
  let b = await box();
  const yMid = b.y + b.height * 0.6;
  for (const frac of [0.3, 0.72]) {
    const x = b.x + b.width * frac;
    v = await st();
    const before = sOf(x, v, b);
    await p.mouse.move(x, yMid);
    await p.mouse.wheel(0, -300);
    await p.waitForTimeout(80);
    const z = await st();
    assert.ok(z.span < v.span, 'wheel up zooms in');
    inBounds(z, 'wheel in');
    near(sOf(x, z, b), before, Math.max(px(z, b) * 1.5, 2), 'anchor after zoom in');
    sameSel(z, sel0, 'wheel in');

    await p.mouse.wheel(0, 150);
    await p.waitForTimeout(80);
    const z2 = await st();
    assert.ok(z2.span > z.span, 'wheel down zooms out');
    inBounds(z2, 'wheel out');
    if (z2.left > 1 && z2.left + z2.span < z2.len - 1)
      near(sOf(x, z2, b), before, Math.max(px(z2, b) * 1.5, 2), 'anchor after zoom out');
    sameSel(z2, sel0, 'wheel out');
  }

  // --- 按钮缩放 ---
  v = await st();
  await p.click('#clipPlus'); await p.waitForTimeout(50);
  let z = await st();
  assert.ok(z.span < v.span, '#clipPlus zooms in');
  inBounds(z, 'plus'); sameSel(z, sel0, 'plus');
  await p.click('#clipMinus'); await p.waitForTimeout(50);
  let z2 = await st();
  assert.ok(z2.span > z.span, '#clipMinus zooms out');
  inBounds(z2, 'minus'); sameSel(z2, sel0, 'minus');

  // --- 适应选区 ---
  await p.click('#clipFit'); await p.waitForTimeout(50);
  v = await st();
  sameSel(v, sel0, 'fit');
  inBounds(v, 'fit');
  assert.ok(v.left <= sel0.a + 1 && v.left + v.span >= sel0.b - 1, 'fit contains selection');
  assert.ok(v.span <= (sel0.b - sel0.a) * 1.6, 'fit is tight around selection');

  // --- 拖时间尺平移：选区不动，跨度不变 ---
  b = await box();
  v = await st();
  const rulerY = b.y + b.height - 10;
  const dx = 120;
  await drag(b.x + b.width * 0.5, rulerY, b.x + b.width * 0.5 + dx, rulerY);
  let pn = await st();
  sameSel(pn, sel0, 'ruler pan');
  near(pn.span, v.span, 1e-6 * v.span + 1e-6, 'pan keeps span');
  inBounds(pn, 'pan');
  near(pn.left, clampN(v.left - dx * px(v, b), 0, v.len - v.span), px(v, b) * 3, 'pan amount (drag right → earlier)');
  await drag(b.x + b.width * 0.5 + dx, rulerY, b.x + b.width * 0.5, rulerY);
  pn = await st();
  sameSel(pn, sel0, 'ruler pan back');
  near(pn.left, v.left, px(v, b) * 3, 'pan back restores view');

  // --- 微调选区左边缘 ---
  await p.click('#clipFit'); await p.waitForTimeout(50);
  b = await box(); v = await st();
  const step = 30, pp = px(v, b);
  let xa = xOf(v.a, v, b);
  await drag(xa, yMid, xa + step, yMid);
  let e = await st();
  near(e.a, v.a + step * pp, pp * 3, 'start edge moved');
  assert.strictEqual(e.b, v.b, 'end edge untouched by start drag');
  near(e.left, v.left, 1e-6, 'edge drag does not pan');
  near(e.span, v.span, 1e-6, 'edge drag does not zoom');

  // --- 微调选区右边缘 ---
  v = e;
  let xb = xOf(v.b, v, b);
  await drag(xb, yMid, xb - step, yMid);
  e = await st();
  near(e.b, v.b - step * pp, pp * 3, 'end edge moved');
  assert.strictEqual(e.a, v.a, 'start edge untouched by end drag');
  assert.ok(e.a < e.b, 'selection stays ordered');

  // --- Shift 拖动整体移动选区 ---
  v = e;
  const len0 = v.b - v.a;
  const xm = xOf((v.a + v.b) / 2, v, b);
  const mv = 40;
  await drag(xm, yMid, xm + mv, yMid, true);
  let m = await st();
  near(m.b - m.a, len0, 1, 'shift move keeps length');
  near(m.a, v.a + mv * pp, pp * 3, 'shift move offset');
  assert.ok(m.a >= 0 && m.b <= m.len, 'shift move stays in song');
  near(m.left, v.left, 1e-6, 'shift move does not pan');
  near(m.span, v.span, 1e-6, 'shift move does not zoom');

  // --- Shift 拖到头被夹住，长度不变 ---
  const xm2 = xOf((m.a + m.b) / 2, m, b);
  await drag(xm2, yMid, b.x - 400, yMid, true);
  let m2 = await st();
  near(m2.b - m2.a, len0, 1, 'clamped shift keeps length');
  assert.ok(m2.a >= 0, 'clamped at 0');

  // --- 适应/回全曲不改变调整后的选区 ---
  const selN = { a: m2.a, b: m2.b };
  await p.click('#clipFit'); await p.waitForTimeout(50);
  sameSel(await st(), selN, 'fit after edits');
  await p.click('#clipReset'); await p.waitForTimeout(50);
  v = await st();
  sameSel(v, selN, 'reset after edits');
  near(v.left, 0, 1, 'final reset left');
  near(v.span, v.len, 1, 'final reset span');

  function clampN(x, l, h) { return Math.min(h, Math.max(l, x)); }
}

module.exports=verifyZoom;
