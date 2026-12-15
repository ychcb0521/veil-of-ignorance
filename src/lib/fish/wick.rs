#![no_std]
// 72 hours of closed 5m candles and 15 preceding candles for ATR(14).
// Build with rustc --crate-type cdylib --target wasm32-unknown-unknown -O
// -C panic=abort -C strip=symbols wick.rs -o wick.wasm
const N: usize = 879;
type Row = [f64; 5]; // OHLC, ATR (negative means not evaluated)
static mut ROWS: [[Row; N]; 2] = [[[0.; 5]; N]; 2];

#[panic_handler]
fn trap(_: &core::panic::PanicInfo) -> ! { core::arch::wasm32::unreachable() }

#[no_mangle]
pub extern "C" fn buffer() -> *mut f64 { core::ptr::addr_of_mut!(ROWS).cast() }

// offset is new window start minus previous start, in whole candles.
// A changed input invalidates every ATR whose 15-candle dependency includes it.
#[no_mangle]
pub extern "C" fn scan(n: usize, old: usize, offset: i32, multiple: f64) -> i32 {
    if n > N || old > N || n < 16 { return -1; }
    let [rows, prev] = unsafe { &mut *core::ptr::addr_of_mut!(ROWS) };
    let mut tr = [0.; N];
    let mut same = 0;
    let mut hit = 0;
    for i in 0..n {
        let [o, h, l, c, _] = rows[i];
        if !o.is_finite() || !h.is_finite() || !l.is_finite() || !c.is_finite()
            || l <= 0. || l > o || l > c || h < o || h < c { return -1; }
        let j = (i as i32).wrapping_add(offset) as usize;
        rows[i][4] = -1.;
        if i > 0 {
            let close = rows[i-1][3];
            tr[i] = (h-l).max((h-close).abs()).max((l-close).abs());
        }
        if i >= 15 && hit == 0 {
            // Reuse depends on the preceding candles, never on the current drop.
            let atr = if same >= 15 && j < old && prev[j][4] >= 0. {
                prev[j][4]
            } else {
                let mut sum = 0.;
                for x in &tr[i-14..i] { sum += *x; }
                sum / 14.
            };
            rows[i][4] = atr;
            if o-l > atr*multiple { hit = i as i32; }
        }
        same = if j < old && rows[i][..4] == prev[j][..4] { same+1 } else { 0 };
    }
    hit
}
