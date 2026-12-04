const K_PER_A: u32 = 100u;

@group(0) @binding(0) var<storage, read> points_a: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> points_b: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> tgt_vec: vec4<f32>;
@group(0) @binding(3) var<uniform> counts: vec4<u32>;    // x=nA, y=nB
@group(0) @binding(4) var<uniform> thresh: vec4<f32>;    // x=maxDotForMinDist
@group(0) @binding(5) var<storage, read_write> out_best: array<vec4<f32>>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= counts.x) { return; }

  let a = points_a[i].xyz;

  var scores: array<f32, 100>;
  var pair_dots: array<f32, 100>;
  var b_idxs: array<f32, 100>;
  var count: u32 = 0u;
  var worst_pos: u32 = 0u;
  var worst_score: f32 = -1.0e30;

  for (var k: u32 = 0u; k < K_PER_A; k = k + 1u) {
    scores[k] = -1.0e30;
  }

  for (var j: u32 = 0u; j < 16384u; j = j + 1u) {
    if (j >= counts.y) { break; }
    let b = points_b[j].xyz;

    let pair_dot = dot(a, b);
    if (pair_dot > thresh.x) { continue; }

    let s = a + b;
    let den2 = dot(s, s);
    if (den2 <= 1.0e-20) { continue; }

    let mid_num = dot(s, tgt_vec.xyz);
    let score = (mid_num * abs(mid_num)) / den2;

    if (count >= K_PER_A && score <= worst_score) { continue; }

    if (count < K_PER_A) {
      scores[count] = score;
      pair_dots[count] = pair_dot;
      b_idxs[count] = f32(j);
      count = count + 1u;

      if (count == K_PER_A) {
        worst_score = scores[0];
        worst_pos = 0u;
        for (var k: u32 = 1u; k < K_PER_A; k = k + 1u) {
          if (scores[k] < worst_score) {
            worst_score = scores[k];
            worst_pos = k;
          }
        }
      }
    } else {
      scores[worst_pos] = score;
      pair_dots[worst_pos] = pair_dot;
      b_idxs[worst_pos] = f32(j);

      worst_score = scores[0];
      worst_pos = 0u;
      for (var k: u32 = 1u; k < K_PER_A; k = k + 1u) {
        if (scores[k] < worst_score) {
          worst_score = scores[k];
          worst_pos = k;
        }
      }
    }
  }

  let base_out = i * K_PER_A;
  for (var k: u32 = 0u; k < K_PER_A; k = k + 1u) {
    if (k < count) {
      out_best[base_out + k] = vec4<f32>(scores[k], pair_dots[k], b_idxs[k], 1.0);
    } else {
      out_best[base_out + k] = vec4<f32>(-1.0e30, -1.0e30, -1.0, 0.0);
    }
  }
}
