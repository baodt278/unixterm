//! Watches the server through an exec channel that reads /proc. Silent when the server is not Linux.

use serde::Serialize;
use std::time::Instant;

pub const SCRIPT: &str = r#"exec sh -c '[ -r /proc/stat ] || exit 0
while :; do
  read -r a < /proc/stat && echo "$a"
  grep -E "^(MemTotal|MemAvailable):" /proc/meminfo
  read -r a < /proc/loadavg && echo "load $a"
  read -r a < /proc/uptime && echo "up $a"
  df -Pk / | tail -n 1 | sed "s/^/disk /"
  sed -n "s/^ *\([^:]*\):/net \1 /p" /proc/net/dev
  echo end
  sleep 3
done'"#;

#[derive(Serialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    /// Percent. None in the first sample, with nothing to compare to yet.
    pub cpu: Option<f64>,
    pub mem_used: u64,
    pub mem_total: u64,
    pub disk_used: u64,
    pub disk_total: u64,
    /// Bytes per second.
    pub rx: Option<f64>,
    pub tx: Option<f64>,
    pub load: String,
    pub uptime: u64,
}

#[derive(Default, Clone, Copy)]
struct Counters {
    busy: u64,
    total: u64,
    rx: u64,
    tx: u64,
}

#[derive(Default)]
pub struct Parser {
    stats: Stats,
    now: Counters,
    previous: Option<(Counters, Instant)>,
}

impl Parser {
    /// Takes one line at a time and returns the numbers once a sample is complete.
    pub fn line(&mut self, line: &str, at: Instant) -> Option<Stats> {
        let mut words = line.split_whitespace();
        let key = words.next()?;
        let rest: Vec<&str> = words.collect();
        let n = |i: usize| rest.get(i).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
        match key {
            "cpu" => {
                self.now.total = (0..8).map(n).sum();
                // Column 3 is idle, column 4 is iowait.
                self.now.busy = self.now.total - n(3) - n(4);
            }
            "MemTotal:" => self.stats.mem_total = n(0) * 1024,
            "MemAvailable:" => {
                self.stats.mem_used = self.stats.mem_total.saturating_sub(n(0) * 1024)
            }
            "load" => self.stats.load = rest.iter().take(3).copied().collect::<Vec<_>>().join(" "),
            "up" => {
                self.stats.uptime = rest
                    .first()
                    .and_then(|v| v.parse::<f64>().ok())
                    .unwrap_or(0.0) as u64
            }
            "disk" => {
                self.stats.disk_used = n(2) * 1024;
                // used + available, the way df works out its percentage (without the part reserved for root).
                self.stats.disk_total = (n(2) + n(3)) * 1024;
            }
            "net" => {
                let name = rest.first()?;
                // Virtual cards only repeat the traffic of the real one.
                let skip = ["lo", "veth", "docker", "br-", "virbr", "tun", "tap"];
                if !skip.iter().any(|s| name.starts_with(s)) {
                    self.now.rx += n(1);
                    self.now.tx += n(9);
                }
            }
            "end" => {
                if let Some((old, when)) = self.previous {
                    let seconds = at.duration_since(when).as_secs_f64().max(0.001);
                    let total = self.now.total.saturating_sub(old.total);
                    let busy = self.now.busy.saturating_sub(old.busy);
                    self.stats.cpu = (total > 0).then_some(busy as f64 * 100.0 / total as f64);
                    self.stats.rx = Some(self.now.rx.saturating_sub(old.rx) as f64 / seconds);
                    self.stats.tx = Some(self.now.tx.saturating_sub(old.tx) as f64 / seconds);
                }
                self.previous = Some((self.now, at));
                self.now = Counters::default();
                return Some(self.stats.clone());
            }
            _ => {}
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn computes_rates_between_samples() {
        let start = Instant::now();
        let mut p = Parser::default();
        let mut feed = |cpu: &str, net: &str, at| {
            let text = format!(
                "cpu  {cpu}\nMemTotal: 1000 kB\nMemAvailable: 400 kB\nload 0.10 0.20 0.30 1/2 3\nup 90.5 1\ndisk /dev/sda1 100 40 40 50% /\nnet lo 999 0 0 0 0 0 0 0 999\nnet eth0 {net}\nend"
            );
            text.lines().filter_map(|l| p.line(l, at)).next().unwrap()
        };
        let a = feed("10 0 10 80 0 0 0 0", "1000 0 0 0 0 0 0 0 500", start);
        assert_eq!((a.cpu, a.rx), (None, None));
        let b = feed(
            "30 0 20 150 0 0 0 0",
            "3000 0 0 0 0 0 0 0 1500",
            start + Duration::from_secs(2),
        );
        assert_eq!((b.cpu, b.rx, b.tx), (Some(30.0), Some(1000.0), Some(500.0)));
        assert_eq!((b.mem_used, b.mem_total), (600 * 1024, 1000 * 1024));
        assert_eq!((b.disk_used, b.disk_total), (40 * 1024, 80 * 1024));
        assert_eq!((b.load.as_str(), b.uptime), ("0.10 0.20 0.30", 90));
    }
}
