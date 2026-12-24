//! Lines sound up with the clock. Windows sends nothing at all while the speakers are
//! quiet, so the gaps have to be filled or every later sound would come too early.
#![cfg_attr(not(windows), allow(dead_code))]
use std::collections::VecDeque;

pub struct Timeline { queue: VecDeque<i16>, sent: u64, rate: f64 }
/// Reading stays this far behind, so that sound has arrived before its turn comes.
const BEHIND: f64 = 0.1;
const SLACK: f64 = 0.03;
impl Timeline {
    pub fn new(rate: u32) -> Self { Timeline { queue: VecDeque::new(), sent: 0, rate: rate as f64 } }
    fn end(&self) -> f64 { (self.sent + self.queue.len() as u64 / 2) as f64 / self.rate }
    /// Adds stereo samples whose last one was heard at `now`, in seconds since the start.
    pub fn push(&mut self, now: f64, stereo: &[i16]) {
        let begins = now - stereo.len() as f64 / 2.0 / self.rate;
        let gap = begins - self.end();
        if gap > SLACK { self.queue.extend(std::iter::repeat_n(0, (gap * self.rate) as usize * 2)); }
        // The sound card's clock runs a little fast: drop the surplus.
        let surplus = if gap < -SLACK { ((-gap * self.rate) as usize * 2).min(stereo.len()) } else { 0 };
        self.queue.extend(&stereo[surplus..]);
    }
    /// Everything that is due by `now`, with silence where nothing was heard.
    pub fn take(&mut self, now: f64, out: &mut Vec<u8>) {
        let due = ((now - BEHIND).max(0.0) * self.rate) as u64;
        for _ in self.sent..due { for _ in 0..2 { out.extend(self.queue.pop_front().unwrap_or(0).to_le_bytes()); } }
        self.sent = self.sent.max(due);
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn play(events: &[(f64, usize)], until: f64) -> Vec<i16> {
        let (mut t, mut out, mut next) = (Timeline::new(1000), Vec::new(), 0);
        for tick in 0..(until * 100.0) as usize {
            let now = tick as f64 / 100.0;
            while next < events.len() && events[next].0 <= now { t.push(events[next].0, &vec![9; events[next].1 * 2]); next += 1; }
            t.take(now, &mut out);
        }
        out.chunks_exact(4).map(|b| i16::from_le_bytes([b[0], b[1]])).collect()
    }
    #[test]
    fn sound_after_silence_keeps_its_place() {
        let heard = play(&(0..50).map(|i| (3.0 + i as f64 / 100.0, 10)).collect::<Vec<_>>(), 5.0);
        let (first, last) = (heard.iter().position(|&s| s == 9).unwrap(), heard.iter().rposition(|&s| s == 9).unwrap());
        assert!(first.abs_diff(2990) < 5 && last.abs_diff(3490) < 5, "{first} {last}");
        assert_eq!(heard[first..=last].iter().filter(|&&s| s == 0).count(), 0, "no crackle in the middle");
        assert!(heard.len().abs_diff(4890) < 15);
    }
    #[test]
    fn a_fast_sound_card_does_not_drift() {
        let heard = play(&(1..6000).map(|i| (i as f64 / 100.0, if i % 10 == 0 { 11 } else { 10 })).collect::<Vec<_>>(), 60.0);
        assert!(heard.iter().filter(|&&s| s == 0).count() < 20);
    }
}
