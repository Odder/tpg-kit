/**
 * "Show me the maths" — the full derivation behind a solve, then this photo's
 * numbers laid out so every step is checkable by hand.
 *
 * Part A is a rendered mathematical write-up (formulas via katex, links to the
 * underlying theorems) built entirely from the solver's own `explainPinpoint`
 * output, so the equations and the numbers can never drift apart. Part B is
 * the per-landmark tables. The whole thing copies as a plain-text report.
 */

import { createMemo, createSignal, For, Loading, Show } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import { formatCoordinate } from '@tpg-kit/geo';
import { renderMathMarkdown } from '@tpg-kit/shell/markdown';
import { installedSite } from '@tpg-kit/shell';
import type { PinpointSolution, PinpointExplanation, PinpointResidual } from '@tpg-kit/pinpoint';
import { formatHeading, formatMeters, type Landmark, type LoadedPhoto } from './types';
import './maths.css';

export interface FovCheckInfo {
  hfovDeg: number;
  sigmaHfovDeg: number;
  reliable: boolean;
  significant: boolean;
  k1?: number;
  sigmaK1?: number;
  currentFov: number;
}

interface MathsModalProps {
  isOpen: boolean;
  onClose: () => void;
  photo: LoadedPhoto | null;
  exifSummary: string;
  fovDeg: number | null;
  fovSource: string;
  k1: number;
  landmarks: Landmark[];
  solution: PinpointSolution | null;
  explanation: PinpointExplanation | null;
  fovCheck: FovCheckInfo | null;
  gpsDeltaM: number | null;
}

const DEG = Math.PI / 180;

const REF = {
  pinhole: 'https://en.wikipedia.org/wiki/Pinhole_camera_model',
  aov: 'https://en.wikipedia.org/wiki/Angle_of_view',
  distortion: 'https://en.wikipedia.org/wiki/Distortion_(optics)#Radial_distortion',
  inscribed: 'https://en.wikipedia.org/wiki/Inscribed_angle',
  resection: 'https://en.wikipedia.org/wiki/Snellius%E2%80%93Pothenot_problem',
  circularMean: 'https://en.wikipedia.org/wiki/Circular_mean',
  gaussNewton: 'https://en.wikipedia.org/wiki/Gauss%E2%80%93Newton_algorithm',
  levenberg: 'https://en.wikipedia.org/wiki/Levenberg%E2%80%93Marquardt_algorithm',
  greatCircle: 'https://en.wikipedia.org/wiki/Great-circle_navigation',
  haversine: 'https://en.wikipedia.org/wiki/Haversine_formula',
  uncertainty: 'https://en.wikipedia.org/wiki/Propagation_of_uncertainty',
};

/** A distance inside a formula, where a bare comma would get a space after it ("1, 234 ft"). */
const inMath = (m: number) => formatMeters(m).replaceAll(',', '{,}');

/**
 * The full derivation as Markdown-with-katex, woven with this solve's numbers.
 * Written with String.raw so the LaTeX backslashes survive the template.
 */
function buildDerivation(
  props: MathsModalProps,
  sol: Extract<PinpointSolution, { status: 'solved' }>,
  ex: PinpointExplanation
): string {
  const W = props.photo?.width ?? 0;
  const H = ex.hfovDeg.toFixed(2);
  const f = Math.round(ex.focalPx);
  const n = ex.observations.length;
  const cam = formatCoordinate(sol.camera.lat, sol.camera.lng, 6);
  const heading = formatHeading(sol.headingDeg);
  const rms = sol.rmsDeg.toFixed(3);
  const pair = ex.pairs[0];
  const tilted = ex.pitchDeg !== 0 || ex.rollDeg !== 0;

  const parts: string[] = [];

  parts.push(String.raw`## 1 · From pixels to an angle

A photo is a [pinhole projection](${REF.pinhole}): the lens maps the *direction* of each incoming ray to a point on the sensor. Run that backwards and a pixel position becomes an angle. Given a horizontal [field of view](${REF.aov}) $H$ across an image $W$ pixels wide, the focal length in pixels is

$$ f \;=\; \frac{W}{2\,\tan\!\left(H/2\right)} \;=\; \frac{${W}}{2\,\tan\!\left(${H}^{\circ}/2\right)} \;=\; ${f}\ \text{px}. $$

A landmark $x$ pixels from the optical centre $c_x$ then lies at a horizontal angle

$$ \theta \;=\; \arctan\!\left(\frac{x - c_x}{f}\right) $$

off the optical axis. That one relation — pixels $\leftrightarrow$ angle — is the entire camera model.`);

  if (ex.k1 !== 0) {
    parts.push(String.raw`Real lenses bow straight lines a little. We undo that first with a one-term [radial distortion](${REF.distortion}) model — with $r$ the click's distance from centre in focal lengths,

$$ x' \;=\; x\,\bigl(1 + k_1 r^2\bigr), \qquad k_1 = ${ex.k1.toFixed(3)}. $$`);
  }

  parts.push(String.raw`### If the camera wasn't level

The clean $\arctan$ assumes a level camera. Tilt it — pitch $\varphi$ (nose up) and roll $\rho$ — and a ray's true *compass* bearing also depends on how high it sits in the frame. Rotate the corrected point $(x, y)$ by the roll, then account for the pitch:

$$ x_r = x\cos\rho - y\sin\rho, \qquad y_r = x\sin\rho + y\cos\rho, $$
$$ \theta \;=\; \operatorname{atan2}\!\bigl(x_r,\;\; \cos\varphi + y_r\sin\varphi\bigr). $$

At $\varphi = \rho = 0$ this collapses straight back to $\arctan(x/f)$.` +
    (tilted
      ? String.raw` Here the camera is tilted: $\varphi = ${ex.pitchDeg.toFixed(1)}^{\circ}$, $\rho = ${ex.rollDeg.toFixed(1)}^{\circ}$.`
      : String.raw` This photo was taken level, so it makes no difference here.`));

  parts.push(String.raw`## 2 · A pair of landmarks pins an arc

The heading is unknown, but it cancels from the angle *between* two landmarks: $\delta_{ab} = \theta_b - \theta_a$. And the locus of points that see a fixed segment under a fixed angle is a circular arc — the [inscribed-angle theorem](${REF.inscribed}). For two landmarks a distance $D$ apart appearing $\delta$ apart, that arc has radius

$$ R \;=\; \frac{D}{2\sin\delta}. $$` +
    (pair && pair.arcRadiusM
      ? String.raw`

For this photo's first pair, $D = ${inMath(pair.chordM)}$ seen $\delta = ${pair.separationDeg.toFixed(2)}^{\circ}$ apart gives $R = ${inMath(pair.arcRadiusM)}$. Every pair contributes one such arc — the grey construction arcs on the map.`
      : ''));

  parts.push(String.raw`## 3 · Where the arcs cross

Three landmarks give arcs that intersect at a single point — the classic [three-point resection](${REF.resection}) (Snellius–Pothenot). With only two landmarks a whole arc survives, which is exactly the red locus the tool draws before you place a third.`);

  parts.push(String.raw`## 4 · Best fit over every sight line

Four or more landmarks over-determine the position, so we minimise the total angular error instead of trusting one intersection. Writing the camera position as $\mathbf{p}$, landmark $i$ contributes a residual

$$ r_i \;=\; \beta_i(\mathbf{p}) \;-\; h \;-\; \theta_i, $$

where $\beta_i(\mathbf{p})$ is the true bearing to landmark $i$ and $h$ is the still-unknown heading. We don't search over $h$: for any position the best heading is the [circular mean](${REF.circularMean}) of the leftover angles,

$$ h \;=\; \operatorname{atan2}\!\Bigl(\textstyle\sum_i \sin(\beta_i - \theta_i),\;\; \sum_i \cos(\beta_i - \theta_i)\Bigr), $$

so it's eliminated analytically at every step (and its direction projected out of the Jacobian). The remaining two-dimensional fit is solved by damped [Gauss–Newton](${REF.gaussNewton}) / [Levenberg–Marquardt](${REF.levenberg}), stepped with the bearing gradient

$$ \frac{\partial \beta}{\partial \mathbf{p}} \;=\; \frac{(-\Delta y,\; \Delta x)}{\Delta x^2 + \Delta y^2}. $$

For this photo the fit settled on **${cam}**, facing **${heading}° true**, from ${n} landmarks.`);

  parts.push(String.raw`## 5 · Measured on the globe, not a flat map

Bearings and distances are computed on the sphere. Over tens of kilometres a flat-plane bearing drifts by tenths of a degree (meridian convergence) — which would show up as a bogus error on exactly the far landmarks that anchor a solve. The [great-circle](${REF.greatCircle}) initial bearing from $(\varphi_1, \lambda_1)$ to $(\varphi_2, \lambda_2)$ is

$$ \beta \;=\; \operatorname{atan2}\!\bigl(\sin\Delta\lambda\,\cos\varphi_2,\;\; \cos\varphi_1\sin\varphi_2 - \sin\varphi_1\cos\varphi_2\cos\Delta\lambda\bigr), $$

and distances use the [haversine formula](${REF.haversine}). Reprojecting each solved bearing back into the frame gives the dashed *Align* lines; the gap to where you clicked is the residual. This solve's root-mean-square residual is **${rms}°**.`);

  const uncSentence =
    sol.uncertaintyM !== null
      ? String.raw`That spread is the reported **±${formatMeters(sol.uncertaintyM)}** (1σ). `
      : '';
  parts.push(String.raw`## 6 · How sure this is

Assuming each sight line carries a noise of $\sigma \approx \max(\mathrm{RMS},\,0.15^{\circ})$ and [propagating it](${REF.uncertainty}) through the fit geometry gives the position covariance

$$ \operatorname{Cov}(\hat{\mathbf{p}}) \;=\; \sigma^2\,\bigl(J^{\top} J\bigr)^{-1}. $$

${uncSentence}Landmarks clustered in bearing and distance make $J^{\top}J$ nearly singular — the honest signal that the geometry simply can't pin the spot down, and why the tool then widens or declines the estimate rather than inventing precision.`);

  return parts.join('\n\n');
}

export function MathsModal(props: MathsModalProps) {
  const [copied, setCopied] = createSignal(false);

  const solved = () => {
    const s = props.solution;
    return s?.status === 'solved' ? s : null;
  };
  const landmarkOf = (id: string) => props.landmarks.find((l) => l.id === id);
  const labelOf = (id: string) => {
    const i = props.landmarks.findIndex((l) => l.id === id);
    const lm = props.landmarks[i];
    return lm?.name || `Landmark ${i + 1}`;
  };
  const clickedPx = (id: string) => landmarkOf(id)?.pixel?.x ?? null;
  /** Sideways miss at the landmark's distance, metres. */
  const missAt = (r: PinpointResidual) => Math.abs(r.errorDeg) * DEG * r.distanceM;

  // Render the derivation only while the modal is open (dynamic imports + katex
  // shouldn't fire in the background as the solve updates behind a closed modal).
  const derivation = createMemo(() => {
    const sol = solved();
    return props.isOpen && sol && props.explanation
      ? buildDerivation(props, sol, props.explanation)
      : null;
  });
  // The derivation typeset: asked for when there is one, and waited for under the <Loading> where
  // it's shown. A renderer that can't load (it's fetched with the first derivation) is caught here
  // and warned about: the numbers below it still show, and an error left in the memo would stop Solid.
  const html = createMemo(() => {
    const md = derivation();
    if (md === null) return '';
    return renderMathMarkdown(md).catch((e) => {
      console.warn('[pinpoint] the maths failed to typeset:', e);
      return '';
    });
  });
  /** The solve and its working, together: what the page's content is made from. */
  const shown = createMemo(() => {
    const sol = solved();
    const ex = props.explanation;
    return sol && ex ? { sol, ex } : null;
  });

  function copyReport() {
    void navigator.clipboard.writeText(buildReport(props)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  const Badge = (p: { id: string }) => {
    const i = () => props.landmarks.findIndex((l) => l.id === p.id);
    return (
      <span
        class="inline-grid place-items-center w-4 h-4 rounded-full text-[9px] font-bold text-white align-middle"
        style={{ 'background-color': landmarkOf(p.id)?.color ?? '#888' }}
      >
        {i() + 1}
      </span>
    );
  };

  return (
    <Modal isOpen={props.isOpen} onClose={props.onClose} title="Show me the maths" size="lg">
      <div class="max-h-[75vh] overflow-y-auto px-4 md:px-6 py-4 space-y-5 text-sm text-text-secondary">
        <Show
          when={shown()}
          keyed
          fallback={<p>Solve a position first — then this page walks through exactly how it was found.</p>}
        >
          {({ sol, ex }) => {
            return (
              <>
                <p>
                  Nothing here is a black box: the position falls out of plain trigonometry, and
                  every number below can be checked by hand. The derivation comes first, then this
                  photo's numbers.
                </p>

                {/* Camera setup — FOV, distortion and tilt actually in play */}
                <div class="flex flex-wrap gap-1.5 text-[11px]">
                  <span class="px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-text-secondary">
                    FOV {ex.hfovDeg.toFixed(2)}°
                  </span>
                  <Show when={ex.k1 !== 0}>
                    <span class="px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-text-secondary">
                      lens k₁ {ex.k1.toFixed(3)}
                    </span>
                  </Show>
                  <span
                    class={`px-2 py-0.5 rounded-full border ${
                      ex.pitchDeg !== 0 || ex.rollDeg !== 0
                        ? 'bg-cyan-400/10 border-cyan-400/40 text-cyan-300'
                        : 'bg-white/5 border-white/10 text-text-muted'
                    }`}
                  >
                    {ex.pitchDeg !== 0 || ex.rollDeg !== 0
                      ? `tilt: pitch ${ex.pitchDeg.toFixed(1)}° · roll ${ex.rollDeg.toFixed(1)}°`
                      : 'level (no tilt)'}
                  </span>
                </div>
                <Show when={ex.pitchDeg !== 0 || ex.rollDeg !== 0}>
                  <p class="text-xs text-cyan-200/90">
                    The camera was tilted, so every viewing angle below is measured with the tilt
                    folded in — a tilted camera's bearings depend on how high each landmark sits in
                    the frame (see step 1's tilt formula), not just its sideways offset.
                  </p>
                </Show>

                {/* Part A — the derivation, rendered from the solver's own numbers */}
                <Loading
                  fallback={
                    <div class="flex items-center justify-center py-10 gap-3 text-text-secondary">
                      <div class="animate-spin w-4 h-4 border-2 border-accent-blue border-t-transparent rounded-full" />
                      <span class="text-sm">Typesetting the maths…</span>
                    </div>
                  }
                >
                  <div class="pp-prose" innerHTML={html()} />
                </Loading>

                <hr class="border-white/10" />

                <h3 class="text-text-primary font-semibold text-base">This photo, number by number</h3>

                {/* Pixels → angles */}
                <section class="space-y-2">
                  <p class="text-xs text-text-muted">
                    Each landmark's offset from the optical centre ({Math.round(ex.principalXPx)} px),
                    turned into a viewing angle through <code class="bg-bg-tertiary px-1 rounded">atan((x−cₓ)/f)</code>
                    {' '}with f = {Math.round(ex.focalPx)} px
                    <Show when={ex.k1 !== 0}> (after k₁ = {ex.k1.toFixed(3)} distortion correction)</Show>
                    <Show when={ex.pitchDeg !== 0 || ex.rollDeg !== 0}>
                      {' '}and the {ex.pitchDeg.toFixed(1)}° / {ex.rollDeg.toFixed(1)}° tilt
                    </Show>
                    .
                  </p>
                  <table class="w-full text-xs">
                    <thead>
                      <tr class="text-text-muted text-left">
                        <th class="py-1 pr-2 font-medium">Landmark</th>
                        <th class="py-1 pr-2 font-medium text-right">Offset from centre</th>
                        <th class="py-1 font-medium text-right">Angle in frame</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={ex.observations}>
                        {(o) => (
                          <tr class="border-t border-white/5">
                            <td class="py-1 pr-2">
                              <Badge id={o.id} /> <span class="text-text-primary">{labelOf(o.id)}</span>
                            </td>
                            <td class="py-1 pr-2 text-right font-mono">
                              {o.offsetPx >= 0 ? '+' : ''}{Math.round(o.offsetPx)} px
                            </td>
                            <td class="py-1 text-right font-mono">
                              {o.obsDeg >= 0 ? '+' : ''}{o.obsDeg.toFixed(3)}°
                            </td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </section>

                {/* Pair constraints */}
                <section class="space-y-2">
                  <p class="text-xs text-text-muted">
                    Each neighbouring pair's angular separation fixes an inscribed-angle arc of
                    radius <code class="bg-bg-tertiary px-1 rounded">R = D / (2·sin δ)</code> — the grey
                    arcs on the map.
                  </p>
                  <table class="w-full text-xs">
                    <thead>
                      <tr class="text-text-muted text-left">
                        <th class="py-1 pr-2 font-medium">Pair</th>
                        <th class="py-1 pr-2 font-medium text-right">Appear apart</th>
                        <th class="py-1 pr-2 font-medium text-right">Really apart</th>
                        <th class="py-1 font-medium text-right">Arc radius</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={ex.pairs}>
                        {(pair) => (
                          <tr class="border-t border-white/5">
                            <td class="py-1 pr-2">
                              <Badge id={pair.aId} /> + <Badge id={pair.bId} />
                            </td>
                            <td class="py-1 pr-2 text-right font-mono">{pair.separationDeg.toFixed(3)}°</td>
                            <td class="py-1 pr-2 text-right font-mono">{formatMeters(pair.chordM)}</td>
                            <td class="py-1 text-right font-mono">
                              {pair.arcRadiusM ? formatMeters(pair.arcRadiusM) : '— (too narrow)'}
                            </td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </section>

                {/* Line-up */}
                <section class="space-y-2">
                  <p class="text-xs text-text-muted">
                    Run it backwards: from the solved position, each landmark's true bearing predicts
                    where it should sit in the photo. The gap to your click is the error — the dashed
                    <i>Align</i> lines made numeric.
                  </p>
                  <table class="w-full text-xs">
                    <thead>
                      <tr class="text-text-muted text-left">
                        <th class="py-1 pr-2 font-medium">Landmark</th>
                        <th class="py-1 pr-2 font-medium text-right">Distance</th>
                        <th class="py-1 pr-2 font-medium text-right">Predicted vs clicked</th>
                        <th class="py-1 pr-2 font-medium text-right">Error</th>
                        <th class="py-1 font-medium text-right">Miss at that range</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={sol.residuals}>
                        {(r) => {
                          /** How far the solved column is from the click, as the cell shows it. */
                          const dPx = () => {
                            const px = clickedPx(r.id);
                            if (px === null || !isFinite(r.predictedPx)) return '—';
                            const d = r.predictedPx - px;
                            return `${d >= 0 ? '+' : ''}${d.toFixed(1)} px`;
                          };
                          return (
                            <tr class="border-t border-white/5">
                              <td class="py-1 pr-2">
                                <Badge id={r.id} /> <span class="text-text-primary">{labelOf(r.id)}</span>
                              </td>
                              <td class="py-1 pr-2 text-right font-mono">{formatMeters(r.distanceM)}</td>
                              <td class="py-1 pr-2 text-right font-mono">
                                {dPx()}
                              </td>
                              <td class={`py-1 pr-2 text-right font-mono ${Math.abs(r.errorDeg) > 1 ? 'text-accent-orange' : ''}`}>
                                {r.errorDeg >= 0 ? '+' : ''}{r.errorDeg.toFixed(3)}°
                              </td>
                              <td class="py-1 text-right font-mono">{formatMeters(missAt(r))}</td>
                            </tr>
                          );
                        }}
                      </For>
                      <tr class="border-t border-white/10 text-text-primary">
                        <td class="py-1 pr-2 font-medium" colspan={3}>
                          Root-mean-square of all errors
                        </td>
                        <td class="py-1 pr-2 text-right font-mono font-medium">{sol.rmsDeg.toFixed(3)}°</td>
                        <td />
                      </tr>
                    </tbody>
                  </table>
                </section>

                {/* Cross-checks */}
                <section class="space-y-2">
                  <h4 class="text-text-primary font-medium">Cross-checks</h4>
                  <ul class="space-y-1.5 list-disc list-inside">
                    <Show when={props.fovCheck?.reliable && props.fovCheck}>
                      {(check) => (
                        <li>
                          Fitting the FOV itself against the landmarks gives{' '}
                          {check().hfovDeg.toFixed(2)}° ± {check().sigmaHfovDeg.toFixed(2)}°
                          {' '}— {check().significant
                            ? 'suggesting a correction to the value in use.'
                            : `consistent with the ${check().currentFov.toFixed(2)}° in use.`}
                        </li>
                      )}
                    </Show>
                    <Show when={props.gpsDeltaM !== null}>
                      <li>
                        For reference only: the photo's EXIF GPS tag sits{' '}
                        {formatMeters(props.gpsDeltaM!)} from this solution. It plays no part in the
                        solve and isn't evidence either way — tags can be missing, stale or wrong.
                      </li>
                    </Show>
                    <li>Bearings are great-circle; distances are haversine — no flat-map shortcuts.</li>
                  </ul>
                </section>

                <div class="flex items-center gap-2 pt-1 border-t border-white/10">
                  <Button size="sm" variant="secondary" onClick={copyReport}>
                    {copied() ? 'Copied ✓' : 'Copy as text'}
                  </Button>
                  <span class="text-xs text-text-muted">
                    Paste-ready summary of everything above — for Discord or wherever the debate is.
                  </span>
                </div>
              </>
            );
          }}
        </Show>
      </div>
    </Modal>
  );
}

function buildReport(props: MathsModalProps): string {
  const sol = props.solution?.status === 'solved' ? props.solution : null;
  const ex = props.explanation;
  if (!sol || !ex) return '';
  const label = (id: string) => {
    const i = props.landmarks.findIndex((l) => l.id === id);
    return `#${i + 1} ${props.landmarks[i]?.name || `Landmark ${i + 1}`}`.trim();
  };
  const lines: string[] = [];
  lines.push('Pinpoint — how this camera position was found');
  if (props.photo) {
    lines.push(`Photo: ${props.photo.fileName} (${props.photo.width}×${props.photo.height} px)` +
      (props.exifSummary ? ` · ${props.exifSummary}` : ''));
  }
  lines.push(`FOV: ${ex.hfovDeg.toFixed(2)}°${props.fovSource ? ` — ${props.fovSource}` : ''}`);
  if (ex.k1 !== 0) lines.push(`Lens correction k1: ${ex.k1.toFixed(3)}`);
  if (ex.pitchDeg !== 0 || ex.rollDeg !== 0) {
    lines.push(`Camera tilt: pitch ${ex.pitchDeg.toFixed(1)}°, roll ${ex.rollDeg.toFixed(1)}°`);
  }
  lines.push('');
  lines.push(`1) Pixels → angles. Focal length f = ${props.photo?.width}px / (2·tan(${ex.hfovDeg.toFixed(2)}°/2)) = ${Math.round(ex.focalPx)}px;`);
  lines.push(`   a click d px off-centre is seen atan(d/f) from the optical axis${ex.k1 !== 0 ? ' (after k1 undistortion)' : ''}${ex.pitchDeg !== 0 || ex.rollDeg !== 0 ? ', adjusted for tilt' : ''}.`);
  for (const o of ex.observations) {
    lines.push(`   ${label(o.id)}: ${o.offsetPx >= 0 ? '+' : ''}${Math.round(o.offsetPx)}px → ${o.obsDeg >= 0 ? '+' : ''}${o.obsDeg.toFixed(3)}°`);
  }
  lines.push('');
  lines.push('2) Pair arcs (inscribed-angle theorem: R = D / (2·sin δ), heading-independent):');
  for (const p of ex.pairs) {
    lines.push(`   ${label(p.aId)} + ${label(p.bId)}: δ=${p.separationDeg.toFixed(3)}°, D=${formatMeters(p.chordM)} → arc R=${p.arcRadiusM ? formatMeters(p.arcRadiusM) : 'degenerate'}`);
  }
  lines.push('');
  lines.push(`3) All ${ex.pairs.length} arcs cross (least-squares refined) at:`);
  lines.push(`   ${formatCoordinate(sol.camera.lat, sol.camera.lng, 6)} · heading ${formatHeading(sol.headingDeg)}° true`);
  lines.push('');
  lines.push('4) Line-up check (predicted bearing vs clicked pixel):');
  for (const r of sol.residuals) {
    const lm = props.landmarks.find((l) => l.id === r.id);
    const dPx = lm?.pixel && isFinite(r.predictedPx) ? r.predictedPx - lm.pixel.x : null;
    lines.push(
      `   ${label(r.id)}: ${formatMeters(r.distanceM)} away · off by ${r.errorDeg >= 0 ? '+' : ''}${r.errorDeg.toFixed(3)}°` +
      (dPx !== null ? ` (${dPx >= 0 ? '+' : ''}${dPx.toFixed(1)}px)` : '') +
      ` ≈ ${formatMeters(Math.abs(r.errorDeg) * DEG * r.distanceM)} at that range`
    );
  }
  lines.push(`   RMS ${sol.rmsDeg.toFixed(3)}°${sol.exactFit ? ' (exact 3-landmark fit)' : ''}`);
  lines.push('');
  const sure: string[] = [];
  if (sol.uncertaintyM !== null) sure.push(`position ±${formatMeters(sol.uncertaintyM)} (1σ)`);
  if (props.fovCheck?.reliable) {
    sure.push(`FOV cross-check ${props.fovCheck.hfovDeg.toFixed(2)}°±${props.fovCheck.sigmaHfovDeg.toFixed(2)}° (${props.fovCheck.significant ? 'suggests correction' : 'consistent'})`);
  }
  lines.push(`5) Confidence: ${sure.join(' · ')}`);
  if (props.gpsDeltaM !== null) {
    lines.push(`   (Reference: the photo's EXIF GPS tag is ${formatMeters(props.gpsDeltaM)} away — not used in the solve, not ground truth.)`);
  }
  lines.push('');
  lines.push(`Made with ${installedSite().name} — /analysis/pinpoint`);
  return lines.join('\n');
}
