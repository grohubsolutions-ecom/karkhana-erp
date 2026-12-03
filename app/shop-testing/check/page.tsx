"use client";
/* PRICE CHECK — for the salesman on the shop floor, on his own phone.
 *
 * Three ways in, all ending at the same card:
 *   camera  point at the tag
 *   mic     say it: "300 rupay ki men t shirt summer"
 *   typing  barcode, name or price
 * The card shows the price, how many this shop has, how many the other
 * branches have, and the barcode itself — so nobody walks to the counter to
 * ask, and a piece with a missing tag can still be found and re-tagged. */
import { useEffect, useMemo, useRef, useState } from "react";
import { ScanLine, Camera, Mic, MicOff, Search, ChevronLeft } from "lucide-react";
import { PosPage, Card, ErrorBar, CameraScanner, Barcode, inputCls, cameraScanSupported } from "@/components/pos/ui";
import { beep, findByBarcode, pos, rs, smartFind, useCatalog, useShop, type Item } from "@/lib/pos";

type Rec = { lang: string; interimResults: boolean; maxAlternatives: number; start: () => void; stop: () => void;
  onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };

export default function CheckPage() {
  const shop = useShop();
  const { items, loading, err: catErr } = useCatalog();
  const [text, setText] = useState("");
  const [one, setOne] = useState<Item | null>(null);
  const [others, setOthers] = useState<{ branch: string; qty: number }[]>([]);
  const [cam, setCam] = useState(false);
  const [listening, setListening] = useState(false);
  const [err, setErr] = useState("");
  const rec = useRef<Rec | null>(null);

  const found = useMemo(() => (text.trim().length >= 2 ? smartFind(items, text, 40) : null), [text, items]);

  useEffect(() => {
    setOthers([]);
    if (!one) return;
    let live = true;
    pos<{ branch: string; qty: number }[]>("pos_stock_everywhere", { p_product: one.id }).then((r) => { if (live) setOthers(r ?? []); }).catch(() => {});
    return () => { live = false; };
  }, [one]);

  function scanned(code: string) {
    const it = findByBarcode(code);
    if (it) { beep(true); setOne(it); setCam(false); setErr(""); }
    else { beep(false); setErr(`Barcode ${code} is not in this shop's product list`); }
  }

  function talk() {
    if (listening) { rec.current?.stop(); return; }
    const W = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
    const SR = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!SR) { setErr("This phone cannot listen. Type it instead."); return; }
    const r = new SR();
    /* English-India hears Roman Urdu mixed with English words (men, shirt,
       summer, three hundred) and writes it in Latin letters, which is what the
       product names are written in. Urdu-Pakistan would write Urdu script. */
    r.lang = "en-IN"; r.interimResults = false; r.maxAlternatives = 1;
    r.onresult = (e) => { setOne(null); setText(e.results[0][0].transcript); };
    r.onend = () => setListening(false);
    r.onerror = () => { setListening(false); setErr("Did not hear it. Try again, closer to the phone."); };
    rec.current = r; setErr(""); setListening(true); r.start();
  }

  return (
    <PosPage title="Price check" Icon={ScanLine} tone="bg-[#7c3aed]">
      <ErrorBar msg={err || catErr} onClose={() => setErr("")} />
      <div className="mx-auto max-w-2xl">
        <div className="grid grid-cols-2 gap-3">
          <button onClick={() => setCam(true)} className="flex min-h-[110px] flex-col items-center justify-center gap-1 rounded-3xl bg-[#7c3aed] text-white shadow-card active:scale-[0.98]">
            <Camera size={42} /><span className="text-[18px] font-extrabold">SCAN</span><span className="text-[11px] font-semibold opacity-90">Camera se scan</span>
          </button>
          <button onClick={talk} className={`flex min-h-[110px] flex-col items-center justify-center gap-1 rounded-3xl text-white shadow-card active:scale-[0.98] ${listening ? "animate-pulse bg-danger" : "bg-[#0f766e]"}`}>
            {listening ? <MicOff size={42} /> : <Mic size={42} />}<span className="text-[18px] font-extrabold">{listening ? "LISTENING…" : "SPEAK"}</span><span className="text-[11px] font-semibold opacity-90">Bol kar dhoondein</span>
          </button>
        </div>
        <div className="relative mt-3">
          <Search size={22} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
          <input value={text} onChange={(e) => { setText(e.target.value); setOne(null); }} placeholder={loading ? "Loading products…" : "Barcode, name or price — e.g. 300 men shirt"} className={`${inputCls} h-16 pl-12`} />
        </div>
        {!cameraScanSupported() && <p className="mt-2 text-[12px] font-semibold text-muted">Camera scanning needs Chrome on an Android phone. On other phones, type or speak.</p>}

        {one ? (
          <Card className="mt-4">
            <button onClick={() => setOne(null)} className="mb-2 flex items-center gap-1 text-[13px] font-bold text-muted"><ChevronLeft size={16} /> Back to list</button>
            <div className="text-[20px] font-extrabold leading-tight text-ink dark:text-white">{one.n}</div>
            <div className="text-[13px] font-semibold text-muted">{[one.d, one.s, one.c].filter(Boolean).join(" · ") || "—"}</div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div className="rounded-2xl bg-amber-soft p-4 text-center"><div className="text-[12px] font-extrabold text-ink">PRICE</div><div className="text-[34px] font-extrabold leading-none tabular-nums text-ink">{rs(one.p)}</div></div>
              <div className={`rounded-2xl p-4 text-center ${one.q > 0 ? "bg-success-soft" : "bg-danger-soft"}`}><div className="text-[12px] font-extrabold text-ink">IN THIS SHOP</div><div className="text-[34px] font-extrabold leading-none tabular-nums text-ink">{one.q}</div></div>
            </div>
            <div className="mt-4 flex justify-center rounded-2xl bg-white p-3"><Barcode value={one.b} height={56} /></div>
            {others.length > 1 && (
              <div className="mt-4">
                <div className="text-[13px] font-extrabold text-muted">OTHER BRANCHES</div>
                <div className="mt-1 divide-y divide-line dark:divide-white/10">
                  {others.filter((o) => o.branch !== shop?.name).map((o) => (
                    <div key={o.branch} className="flex justify-between py-2 text-[15px] font-bold text-ink dark:text-white"><span>{o.branch}</span><span className={`tabular-nums ${o.qty > 0 ? "text-[#15803d]" : "text-hint"}`}>{o.qty}</span></div>
                  ))}
                </div>
              </div>
            )}
          </Card>
        ) : found && (
          <div className="mt-4">
            <p className="mb-2 text-[13px] font-bold text-muted">
              {found.hits.length ? `${found.hits.length} found` : "Nothing found"}{found.price ? ` · price ${rs(found.price)}` : ""}{found.words.length ? ` · ${found.words.join(", ")}` : ""}
            </p>
            <div className="space-y-2">
              {found.hits.map((it) => (
                <button key={it.id} onClick={() => setOne(it)} className="flex w-full items-center gap-3 rounded-2xl border border-line bg-surface p-3 text-left shadow-soft active:scale-[0.99] dark:border-white/10 dark:bg-[#201c17]">
                  <span className="min-w-0 flex-1"><span className="block truncate text-[16px] font-bold text-ink dark:text-white">{it.n}</span><span className="block text-[12px] font-semibold text-muted">{it.b} · {it.d ?? "—"}</span></span>
                  <span className="text-right"><span className="block text-[17px] font-extrabold tabular-nums text-ink dark:text-white">{rs(it.p)}</span><span className={`block text-[12px] font-bold ${it.q > 0 ? "text-[#15803d]" : "text-danger"}`}>stock {it.q}</span></span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      {cam && <CameraScanner onClose={() => setCam(false)} onCode={scanned} />}
    </PosPage>
  );
}
