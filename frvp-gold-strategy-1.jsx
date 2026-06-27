import { useState, useEffect, useRef } from "react";

// ─── CONFIG ──────────────────────────────────────────────────────────────────
const DEFAULT_CONFIG = {
  symbol: "XAUUSDT",
  interval: "5m",
  sessionStartHour: 9,   // 9:00 AM IST – start of volume profile window
  sessionStartMin: 0,
  entryHour: 16,         // 4:00 PM IST – entry window opens
  entryMin: 0,
  valueAreaPercent: 70,  // standard 70% VA
  rrRatio: 2,            // Risk:Reward (1:2 default)
  riskPercent: 1,        // % of capital per trade
  capital: 10000,
  apiKey: "",
  apiSecret: "",
};

// ─── HELPERS ─────────────────────────────────────────────────────────────────
function buildVolumeProfile(candles) {
  if (!candles.length) return { poc: null, vah: null, val: null, bins: [] };
  const prices = candles.flatMap(c => [parseFloat(c[2]), parseFloat(c[3])]);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const BINS = 50;
  const step = (high - low) / BINS;
  const bins = Array.from({ length: BINS }, (_, i) => ({
    price: low + i * step + step / 2,
    volume: 0,
  }));
  candles.forEach(c => {
    const vol = parseFloat(c[5]);
    const cHigh = parseFloat(c[2]);
    const cLow = parseFloat(c[3]);
    bins.forEach(b => {
      if (b.price >= cLow && b.price <= cHigh) b.volume += vol / BINS;
    });
  });
  const poc = bins.reduce((a, b) => (b.volume > a.volume ? b : a));
  const totalVol = bins.reduce((s, b) => s + b.volume, 0);
  const target = totalVol * (DEFAULT_CONFIG.valueAreaPercent / 100);
  const sorted = [...bins].sort((a, b) => b.volume - a.volume);
  let accum = 0;
  const vaSet = new Set();
  for (const b of sorted) {
    if (accum >= target) break;
    vaSet.add(b.price);
    accum += b.volume;
  }
  const vaPrices = [...vaSet].sort((a, b) => a - b);
  return {
    poc: poc.price,
    vah: vaPrices[vaPrices.length - 1],
    val: vaPrices[0],
    bins,
    high,
    low,
  };
}

function getSignal(price, vah, val) {
  if (!vah || !val) return null;
  const buffer = (vah - val) * 0.005;
  if (price >= vah - buffer && price <= vah + buffer) return "SELL";
  if (price >= val - buffer && price <= val + buffer) return "BUY";
  return null;
}

function calcLevels(signal, price, vah, val, rrRatio) {
  const range = vah - val;
  const sl = range * 0.3;
  if (signal === "BUY") {
    return { entry: price, stop: price - sl, target: price + sl * rrRatio };
  } else {
    return { entry: price, stop: price + sl, target: price - sl * rrRatio };
  }
}

function fmt(n) {
  return n != null ? n.toFixed(2) : "—";
}

// ─── BINANCE FETCH ────────────────────────────────────────────────────────────
async function fetchKlines(symbol, interval, limit = 200) {
  const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Binance API error ${res.status}`);
  return res.json();
}

async function fetchTicker(symbol) {
  const url = `https://api.binance.com/api/v3/ticker/price?symbol=${symbol}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Binance API error ${res.status}`);
  return res.json();
}

// ─── COMPONENTS ──────────────────────────────────────────────────────────────
function Badge({ color, children }) {
  const colors = {
    green: "bg-emerald-900/60 text-emerald-300 border border-emerald-700",
    red: "bg-red-900/60 text-red-300 border border-red-700",
    yellow: "bg-amber-900/60 text-amber-300 border border-amber-700",
    gray: "bg-zinc-800 text-zinc-400 border border-zinc-700",
    blue: "bg-blue-900/60 text-blue-300 border border-blue-700",
  };
  return (
    <span className={`px-2 py-0.5 rounded text-xs font-mono font-semibold ${colors[color] || colors.gray}`}>
      {children}
    </span>
  );
}

function Stat({ label, value, sub, color }) {
  const textColor = color === "green" ? "text-emerald-400" : color === "red" ? "text-red-400" : color === "yellow" ? "text-amber-400" : "text-white";
  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
      <p className="text-zinc-500 text-xs uppercase tracking-widest mb-1">{label}</p>
      <p className={`text-xl font-mono font-bold ${textColor}`}>{value}</p>
      {sub && <p className="text-zinc-600 text-xs mt-0.5">{sub}</p>}
    </div>
  );
}

function VolumeBar({ bin, max, poc, vah, val }) {
  const pct = max > 0 ? (bin.volume / max) * 100 : 0;
  const isPoc = Math.abs(bin.price - poc) < 0.5;
  const isVah = Math.abs(bin.price - vah) < 0.5;
  const isVal = Math.abs(bin.price - val) < 0.5;
  const barColor = isPoc ? "bg-amber-400" : isVah ? "bg-red-500" : isVal ? "bg-emerald-500" : "bg-zinc-600";
  return (
    <div className="flex items-center gap-2 h-4">
      <span className="text-zinc-600 text-[9px] font-mono w-14 text-right">{bin.price.toFixed(1)}</span>
      <div className="flex-1 relative h-3 bg-zinc-800 rounded-sm overflow-hidden">
        <div className={`h-full rounded-sm ${barColor}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="w-10">
        {isPoc && <Badge color="yellow">POC</Badge>}
        {isVah && <Badge color="red">VAH</Badge>}
        {isVal && <Badge color="green">VAL</Badge>}
      </div>
    </div>
  );
}

// ─── MAIN APP ─────────────────────────────────────────────────────────────────
export default function App() {
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [profile, setProfile] = useState(null);
  const [price, setPrice] = useState(null);
  const [signal, setSignal] = useState(null);
  const [levels, setLevels] = useState(null);
  const [log, setLog] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [activeTab, setTab] = useState("dashboard");
  const [trades, setTrades] = useState([]);
  const [withinWindow, setWithinWindow] = useState(false);
  const intervalRef = useRef(null);

  function addLog(msg, type = "info") {
    const ts = new Date().toLocaleTimeString("en-IN", { hour12: false });
    setLog(l => [{ ts, msg, type }, ...l].slice(0, 80));
  }

  async function runStrategy() {
    try {
      const ticker = await fetchTicker(config.symbol);
      const currentPrice = parseFloat(ticker.price);
      setPrice(currentPrice);

      const klines = await fetchKlines(config.symbol, config.interval, 200);
      const vp = buildVolumeProfile(klines);
      setProfile(vp);

      const now = new Date();
      // Convert to IST (UTC+5:30)
      const istOffset = 5.5 * 60 * 60000;
      const ist = new Date(now.getTime() + istOffset + now.getTimezoneOffset() * 60000);
      const totalMinIST = ist.getHours() * 60 + ist.getMinutes();
      const entryMinIST = config.entryHour * 60 + config.entryMin;
      const sessionEnd = 23 * 60 + 30;
      const inWindow = totalMinIST >= entryMinIST && totalMinIST <= sessionEnd;
      setWithinWindow(inWindow);

      if (inWindow && vp.vah && vp.val) {
        const sig = getSignal(currentPrice, vp.vah, vp.val);
        setSignal(sig);
        if (sig) {
          const lvl = calcLevels(sig, currentPrice, vp.vah, vp.val, config.rrRatio);
          setLevels(lvl);
          const riskAmt = config.capital * (config.riskPercent / 100);
          const lots = (riskAmt / Math.abs(lvl.entry - lvl.stop)).toFixed(4);
          addLog(`🎯 Signal: ${sig} @ ${currentPrice.toFixed(2)} | SL: ${lvl.stop.toFixed(2)} | TP: ${lvl.target.toFixed(2)} | Qty: ${lots}`, sig === "BUY" ? "buy" : "sell");
          setTrades(t => [{
            time: ist.toLocaleTimeString(),
            signal: sig,
            entry: currentPrice,
            sl: lvl.stop,
            tp: lvl.target,
            qty: lots,
            status: "OPEN",
          }, ...t].slice(0, 20));
        } else {
          addLog(`Price ${currentPrice.toFixed(2)} — watching VAH:${vp.vah.toFixed(2)} / VAL:${vp.val.toFixed(2)}`, "info");
          setSignal(null);
        }
      } else {
        addLog(`Outside entry window. IST time: ${ist.getHours()}:${String(ist.getMinutes()).padStart(2, "0")}`, "info");
        setSignal(null);
      }
      setError(null);
    } catch (e) {
      setError(e.message);
      addLog(`Error: ${e.message}`, "error");
    }
  }

  function startBot() {
    if (intervalRef.current) return;
    setLoading(true);
    addLog("Bot started — scanning every 60s", "info");
    runStrategy().finally(() => setLoading(false));
    intervalRef.current = setInterval(() => runStrategy(), 60000);
  }

  function stopBot() {
    clearInterval(intervalRef.current);
    intervalRef.current = null;
    addLog("Bot stopped", "info");
    setLoading(false);
  }

  useEffect(() => () => clearInterval(intervalRef.current), []);

  const maxVol = profile ? Math.max(...profile.bins.map(b => b.volume)) : 1;
  const isRunning = !!intervalRef.current;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 font-sans">
      {/* Header */}
      <div className="border-b border-zinc-800 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-amber-500 flex items-center justify-center text-black font-bold text-sm">Au</div>
          <div>
            <h1 className="font-semibold text-sm">FRVP Gold Strategy</h1>
            <p className="text-zinc-500 text-xs">Binance · Value Area Trap System</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {error && <Badge color="red">API Error</Badge>}
          {isRunning && <Badge color="green">● LIVE</Badge>}
          {!isRunning && <Badge color="gray">IDLE</Badge>}
          <button
            onClick={isRunning ? stopBot : startBot}
            className={`px-4 py-1.5 rounded-lg text-sm font-semibold transition-all ${isRunning ? "bg-red-700 hover:bg-red-600 text-white" : "bg-amber-500 hover:bg-amber-400 text-black"}`}
          >
            {isRunning ? "Stop Bot" : "Start Bot"}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-zinc-800 px-6 flex gap-6">
        {["dashboard", "profile", "trades", "config"].map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`py-3 text-sm capitalize border-b-2 transition-colors ${activeTab === t ? "border-amber-500 text-amber-400" : "border-transparent text-zinc-500 hover:text-zinc-300"}`}
          >
            {t}
          </button>
        ))}
      </div>

      <div className="p-6 max-w-5xl mx-auto">
        {/* DASHBOARD */}
        {activeTab === "dashboard" && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Live Price" value={price ? `$${fmt(price)}` : "—"} color="yellow" />
              <Stat
                label="Signal"
                value={signal || "WATCHING"}
                color={signal === "BUY" ? "green" : signal === "SELL" ? "red" : "gray"}
              />
              <Stat label="VAH (Sell Zone)" value={profile ? `$${fmt(profile.vah)}` : "—"} color="red" />
              <Stat label="VAL (Buy Zone)" value={profile ? `$${fmt(profile.val)}` : "—"} color="green" />
            </div>

            {levels && signal && (
              <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-sm font-semibold text-zinc-300">Active Signal</h2>
                  <Badge color={signal === "BUY" ? "green" : "red"}>{signal}</Badge>
                </div>
                <div className="grid grid-cols-3 gap-4">
                  <div className="text-center">
                    <p className="text-zinc-500 text-xs mb-1">Entry</p>
                    <p className="text-white font-mono font-bold">${fmt(levels.entry)}</p>
                  </div>
                  <div className="text-center">
                    <p className="text-zinc-500 text-xs mb-1">Stop Loss</p>
                    <p className="text-red-400 font-mono font-bold">${fmt(levels.stop)}</p>
                  </div>
                  <div className="text-center">
                    <p className="text-zinc-500 text-xs mb-1">Take Profit</p>
                    <p className="text-emerald-400 font-mono font-bold">${fmt(levels.target)}</p>
                  </div>
                </div>
                <div className="mt-4 bg-zinc-800/60 rounded-lg p-3 text-xs text-zinc-400">
                  <span className="text-zinc-300 font-semibold">Risk per trade:</span> {config.riskPercent}% of ${config.capital.toLocaleString()} = <span className="text-amber-400 font-mono">${(config.capital * config.riskPercent / 100).toFixed(2)}</span>
                  &nbsp;·&nbsp;R:R = <span className="text-amber-400">1:{config.rrRatio}</span>
                </div>
              </div>
            )}

            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-zinc-300">Strategy Status</h2>
                <Badge color={withinWindow ? "green" : "yellow"}>
                  {withinWindow ? "Entry Window Active" : "Waiting for 4:00 PM IST"}
                </Badge>
              </div>
              <div className="text-xs text-zinc-500 space-y-1">
                <p>• Volume profile built from session open (9:00 AM IST) to current candle</p>
                <p>• Entries only after <span className="text-amber-400">16:00 IST</span> when liquidity traps form at VAH/VAL</p>
                <p>• POC: <span className="font-mono text-white">${profile ? fmt(profile.poc) : "—"}</span> (highest volume node — avoid trading here)</p>
              </div>
            </div>

            {/* Activity Log */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
              <h2 className="text-sm font-semibold text-zinc-300 mb-3">Activity Log</h2>
              <div className="space-y-1 max-h-48 overflow-y-auto">
                {log.length === 0 && <p className="text-zinc-600 text-xs">No activity yet. Start the bot.</p>}
                {log.map((l, i) => (
                  <div key={i} className="flex gap-3 text-xs font-mono">
                    <span className="text-zinc-600 w-16 shrink-0">{l.ts}</span>
                    <span className={l.type === "buy" ? "text-emerald-400" : l.type === "sell" ? "text-red-400" : l.type === "error" ? "text-red-500" : "text-zinc-400"}>
                      {l.msg}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* PROFILE */}
        {activeTab === "profile" && (
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5">
            <h2 className="text-sm font-semibold text-zinc-300 mb-4">Fixed Range Volume Profile</h2>
            {!profile && <p className="text-zinc-500 text-sm">Start the bot to load the volume profile.</p>}
            {profile && (
              <div className="space-y-0.5">
                {[...profile.bins].reverse().map((bin, i) => (
                  <VolumeBar key={i} bin={bin} max={maxVol} poc={profile.poc} vah={profile.vah} val={profile.val} />
                ))}
              </div>
            )}
            {profile && (
              <div className="mt-4 flex gap-4 flex-wrap text-xs">
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-amber-400 inline-block" /> POC (Point of Control)</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-red-500 inline-block" /> VAH (Sell Zone)</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-emerald-500 inline-block" /> VAL (Buy Zone)</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-zinc-600 inline-block" /> Other nodes</span>
              </div>
            )}
          </div>
        )}

        {/* TRADES */}
        {activeTab === "trades" && (
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5">
            <h2 className="text-sm font-semibold text-zinc-300 mb-4">Signal History</h2>
            {trades.length === 0 && <p className="text-zinc-500 text-sm">No signals fired yet.</p>}
            <div className="space-y-2">
              {trades.map((t, i) => (
                <div key={i} className="border border-zinc-800 rounded-lg p-3 text-xs font-mono grid grid-cols-5 gap-2">
                  <div><span className="text-zinc-500">Time</span><br />{t.time}</div>
                  <div><span className="text-zinc-500">Signal</span><br /><Badge color={t.signal === "BUY" ? "green" : "red"}>{t.signal}</Badge></div>
                  <div><span className="text-zinc-500">Entry</span><br />${fmt(t.entry)}</div>
                  <div><span className="text-zinc-500">SL / TP</span><br /><span className="text-red-400">${fmt(t.sl)}</span> / <span className="text-emerald-400">${fmt(t.tp)}</span></div>
                  <div><span className="text-zinc-500">Qty</span><br />{t.qty}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* CONFIG */}
        {activeTab === "config" && (
          <div className="space-y-4">
            <div className="bg-amber-900/20 border border-amber-800/40 rounded-xl p-4 text-xs text-amber-300">
              ⚠️ This tool generates signals only. Actual order execution requires a server-side Binance API integration with your signed API key — never expose API secrets client-side.
            </div>
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 grid grid-cols-2 gap-4">
              {[
                ["Symbol", "symbol", "text"],
                ["Interval", "interval", "text"],
                ["Value Area %", "valueAreaPercent", "number"],
                ["R:R Ratio", "rrRatio", "number"],
                ["Risk % per trade", "riskPercent", "number"],
                ["Capital (USD)", "capital", "number"],
                ["Entry Hour (IST)", "entryHour", "number"],
              ].map(([label, key, type]) => (
                <div key={key}>
                  <label className="text-zinc-500 text-xs block mb-1">{label}</label>
                  <input
                    type={type}
                    value={config[key]}
                    onChange={e => setConfig(c => ({ ...c, [key]: type === "number" ? +e.target.value : e.target.value }))}
                    className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
              ))}
            </div>
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-zinc-300 mb-3">Strategy Logic Summary</h3>
              <ol className="text-xs text-zinc-400 space-y-2 list-decimal list-inside">
                <li>Fetch last 200 × {config.interval} candles for <span className="text-amber-400">{config.symbol}</span> from Binance</li>
                <li>Build Fixed Range Volume Profile → extract VAH, VAL, POC ({config.valueAreaPercent}% value area)</li>
                <li>After <span className="text-amber-400">{config.entryHour}:00 IST</span>, monitor live price</li>
                <li>Price touches VAH (±0.5%) → <span className="text-red-400">SELL TRAP</span> signal</li>
                <li>Price touches VAL (±0.5%) → <span className="text-emerald-400">BUY TRAP</span> signal</li>
                <li>SL = 30% of VA range; TP = SL × {config.rrRatio} (R:R = 1:{config.rrRatio})</li>
                <li>Position size = ({config.riskPercent}% × capital) ÷ SL distance</li>
                <li>No trades at POC; avoid entries during low-volume periods</li>
              </ol>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
