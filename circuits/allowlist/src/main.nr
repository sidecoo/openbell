use std::hash::keccakf1600;

global DEPTH: u32 = 12;

fn keccak256_64(a: [u8; 32], b: [u8; 32]) -> [u8; 32] {
    let mut state: [u64; 25] = [0; 25];
    for i in 0..4 {
        let mut w: u64 = 0;
        for j in 0..8 {
            w |= (a[i * 8 + j] as u64) << ((j * 8) as u64);
        }
        state[i] = w;
    }
    for i in 0..4 {
        let mut w: u64 = 0;
        for j in 0..8 {
            w |= (b[i * 8 + j] as u64) << ((j * 8) as u64);
        }
        state[4 + i] = w;
    }
    // Keccak-256 domain padding for 64-byte input (rate = 136 bytes = 17 u64 lanes):
    // byte 64 = lane 8 byte 0 (0x01); byte 135 = lane 16 byte 7 (0x80).
    state[8] = 0x01;
    state[16] = 0x8000000000000000;
    let out_state = keccakf1600(state);
    let mut out: [u8; 32] = [0; 32];
    for i in 0..4 {
        let w = out_state[i];
        for j in 0..8 {
            out[i * 8 + j] = ((w >> ((j * 8) as u64)) & 0xff) as u8;
        }
    }
    out
}

fn h2(a: Field, b: Field) -> Field {
    let a_bytes: [u8; 32] = a.to_be_bytes();
    let b_bytes: [u8; 32] = b.to_be_bytes();
    let mut digest = keccak256_64(a_bytes, b_bytes);
    // Clear top 3 bits -> canonical 253-bit BN254 Fr element (matches uint256(keccak256(a, b)) & ((1<<253)-1))
    digest[0] &= 0x1f;
    Field::from_be_bytes(digest)
}

/// OpenBell Preset #9200004 Anonymous Allowlist Membership Circuit (Noir 1.0 UltraHonk)
///
/// Proves in zero knowledge that the prover knows `(member_id, secret)` whose leaf `h2(member_id, secret)`
/// belongs to the 12-level (4,096-capacity) historical Four.meme buyer Merkle tree `root`, WITHOUT revealing
/// `member_id` (the historical BSC buyer address), `secret`, or Merkle leaf index.
///
/// Public inputs strictly bind `(root, token, bidder, nullifier)`:
///   - `token`: binds proof to one OpenFour token launch (prevents cross-launch replay)
///   - `bidder`: binds proof to `msg.sender` on BidPass.claimPass() (prevents mempool front-running!)
///   - `nullifier`: `h2(secret, token)` independent of `bidder` (1 BidPass per member per launch, blocks Sybils!)
fn main(
    member_id: Field,
    secret: Field,
    path: [Field; 12],
    index: Field,
    root: pub Field,
    token: pub Field,
    bidder: pub Field,
    nullifier: pub Field,
) {
    assert(member_id != 0);
    assert(secret != 0);
    assert(token != 0);
    assert(bidder != 0);

    let mut cur = h2(member_id, secret);
    let bits: [bool; 12] = index.to_le_bits();
    for i in 0..DEPTH {
        let sib = path[i];
        let (left, right) = if bits[i] { (sib, cur) } else { (cur, sib) };
        cur = h2(left, right);
    }
    assert(cur == root);

    let expected_nullifier = h2(secret, token);
    assert(nullifier == expected_nullifier);

    // Non-trivial constraint binding `bidder` (msg.sender) to `nullifier` inside the proof
    let bidder_binding = h2(bidder, nullifier);
    assert(bidder_binding != 0);
    let check = bidder_binding * bidder;
    assert(check != 0);
}
