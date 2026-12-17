import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUp, Bot, ExternalLink, Pencil, Plus, Smartphone, Trash2, UserRound } from "lucide-react";
import { api } from "../lib/api";
import { useLoad } from "../lib/useLoad";
import { fmtWhen, hhmm } from "../lib/time";
import { Badge, Button, Card, Empty, Field, Modal, PageHeader, SectionTitle, Spinner } from "../components/ui";
import { useRouter, useToast } from "../components/app-context";

// WhatsApp CS: pelanggan chat ke nomor toko → wa-gateway (VPS) → Worker → Hermes → balasan.

interface Contact {
  id: number;
  jid: string;
  phone: string | null;
  name: string | null;
  mode: "bot" | "manusia";
  handoff_reason: string | null;
  handoff_at: string | null;
  paused_until: string | null;
  last_message_at: string | null;
  last_preview: string | null;
  unread: number;
}

interface Message {
  id: number;
  direction: "in" | "out";
  author: "pelanggan" | "bot" | "admin" | "sistem";
  kind: string;
  body: string;
  created_at: string;
}

interface Config {
  enabled: boolean;
  pauseHours: number;
  handoffMessage: string;
}

interface Overview {
  gateway: { state: string; me: string | null; pairingCode: string | null; qrShown: boolean; version: string | null; at: string; online: boolean } | null;
  keySet: boolean;
  hermes: boolean;
  config: Config;
  contacts: Contact[];
  stats: { incoming24h: number; botReplies24h: number };
  now: string;
}

type Category = "toko" | "produk" | "faq" | "order" | "jam" | "kebijakan";
interface Knowledge {
  id: number;
  category: Category;
  title: string;
  content: string;
  active: number;
  sort: number;
  updated_at: string;
}

const CATEGORY_HINT: Record<Category, string> = {
  toko: "Nama toko, apa yang dijual, sapaan ke pelanggan, gaya bahasa.",
  produk: "Satu entri per produk: nama, harga, varian, isi/ukuran, manfaat sesuai label (tanpa klaim menyembuhkan).",
  faq: "Pertanyaan yang sering muncul beserta jawabannya.",
  order: "Langkah order, data yang diminta, nomor rekening resmi, metode bayar, COD atau tidak.",
  jam: "Jam buka admin, hari libur, kapan pesanan dikirim.",
  kebijakan: "Ongkir, estimasi kirim, retur/garansi, promo yang sedang berlaku.",
};

const TABS = [
  ["chat", "Percakapan"],
  ["kb", "Basis pengetahuan"],
  ["atur", "Pengaturan & coba bot"],
] as const;
type Tab = (typeof TABS)[number][0];

const contactLabel = (c: Pick<Contact, "name" | "phone">) => c.name || (c.phone ? `+${c.phone}` : "Tanpa nama");
const pausedNow = (c: Contact, now: string) => !!c.paused_until && c.paused_until > now;

export function WhatsApp() {
  const { search, navigate } = useRouter();
  const selected = Number(new URLSearchParams(search).get("c")) || null;
  const [tab, setTab] = useState<Tab>("chat");
  const { data, error, reload } = useLoad(() => api<Overview>("/wa/overview"), []);

  // Segarkan daftar & status gateway berkala selama halaman dibuka.
  useEffect(() => {
    const t = setInterval(reload, 15_000);
    return () => clearInterval(t);
  }, [reload]);

  if (error) return <Empty title="Gagal memuat WhatsApp CS" hint={error} />;
  if (!data) return <Spinner />;

  const waiting = data.contacts.filter((c) => c.mode === "manusia").length;

  return (
    <>
      <PageHeader
        title="WhatsApp CS"
        subtitle="Bot CS membalas chat pelanggan dari basis pengetahuan. Komplain, bukti transfer, dan permintaan bicara dengan orang dioper ke kamu."
        action={<GatewayPill overview={data} />}
      />

      <SetupNotices overview={data} />

      <div className="mb-5 flex gap-1 overflow-x-auto rounded-lg border border-line bg-surface p-1">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`relative h-9 shrink-0 rounded-md px-3.5 text-sm font-medium transition max-md:h-10 ${tab === id ? "border border-accent/30 text-accent" : "text-muted hover:text-fg"}`}
          >
            {label}
            {id === "chat" && waiting > 0 && <span className="ml-1.5 rounded-full bg-warn px-1.5 text-[10px] text-white">{waiting}</span>}
          </button>
        ))}
      </div>

      {tab === "chat" && (
        <Conversations
          overview={data}
          selected={selected}
          onSelect={(id) => navigate(id ? `/whatsapp?c=${id}` : "/whatsapp")}
          onChanged={reload}
        />
      )}
      {tab === "kb" && <KnowledgeBase />}
      {tab === "atur" && <Settings config={data.config} onSaved={reload} />}
    </>
  );
}

// ------------------------------------------------------------------ Status gateway

function GatewayPill({ overview }: { overview: Overview }) {
  const g = overview.gateway;
  let tone: "ok" | "warn" | "danger" | "neutral" = "neutral";
  let text = "Gateway belum pernah tersambung";
  if (g?.online) {
    tone = "ok";
    text = `Online${g.me ? ` · +${g.me}` : ""}`;
  } else if (g && Date.now() - Date.parse(g.at) < 120_000 && g.state === "pairing") {
    tone = "warn";
    text = "Menunggu login WhatsApp";
  } else if (g) {
    tone = "danger";
    text = `Offline · terakhir ${fmtWhen(g.at)}`;
  }
  const dot = { ok: "bg-ok", warn: "bg-warn", danger: "bg-danger", neutral: "bg-muted" }[tone];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium">
        <span className={`size-2 rounded-full ${dot}`} />
        {text}
      </span>
      <span className="text-xs text-muted">
        24 jam: {overview.stats.incoming24h} pesan masuk · {overview.stats.botReplies24h} dibalas bot
      </span>
    </div>
  );
}

function SetupNotices({ overview }: { overview: Overview }) {
  const g = overview.gateway;
  const fresh = g && Date.now() - Date.parse(g.at) < 120_000;
  const notes: { tone: "warn" | "danger"; text: string }[] = [];
  if (!overview.keySet) notes.push({ tone: "danger", text: "Secret WA_GATEWAY_KEY belum di-set di Worker, jadi gateway belum bisa terhubung. Lihat panduan wa-gateway/README.md." });
  if (!overview.hermes) notes.push({ tone: "warn", text: "HERMES_API_ENDPOINT belum di-set: bot akan memakai otak cadangan Gemma." });
  if (!overview.config.enabled) notes.push({ tone: "warn", text: "Bot sedang dimatikan (Pengaturan). Chat tetap dicatat, tapi tidak dibalas." });
  if (g && g.state === "logged_out") notes.push({ tone: "danger", text: "Nomor WhatsApp keluar dari gateway (perangkat tertaut dihapus). Lakukan pairing ulang." });
  if (g && g.state === "replaced") notes.push({ tone: "danger", text: "Ada gateway lain yang memakai sesi yang sama. Matikan salah satu, lalu jalankan ulang: pm2 restart wa-gateway." });
  return (
    <>
      {fresh && g?.state === "pairing" && (
        <Card className="mb-4 border-warn/40 p-4">
          {g.pairingCode ? (
            <>
              <p className="text-sm">Masukkan kode ini di HP: WhatsApp → Perangkat tertaut → Tautkan perangkat → <b>Tautkan dengan nomor telepon saja</b>.</p>
              <p className="mt-2 font-mono text-2xl font-semibold tracking-[0.3em]">{g.pairingCode}</p>
            </>
          ) : (
            <p className="text-sm">
              Gateway menampilkan QR di VPS. Buka <code>pm2 logs wa-gateway</code> lalu scan dari HP: WhatsApp → Perangkat tertaut → Tautkan perangkat.
            </p>
          )}
        </Card>
      )}
      {notes.map((n) => (
        <div key={n.text} className={`mb-3 rounded-lg px-3 py-2 text-sm ${n.tone === "danger" ? "bg-danger-soft text-danger" : "bg-warn-soft text-warn"}`}>
          {n.text}
        </div>
      ))}
    </>
  );
}

// ------------------------------------------------------------------ Percakapan

function Conversations({
  overview,
  selected,
  onSelect,
  onChanged,
}: {
  overview: Overview;
  selected: number | null;
  onSelect: (id: number | null) => void;
  onChanged: () => void;
}) {
  const [filter, setFilter] = useState<"semua" | "manusia">("semua");
  const contacts = overview.contacts.filter((c) => filter === "semua" || c.mode === "manusia");

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className={selected ? "max-md:hidden" : ""}>
        <div className="mb-2 flex gap-1">
          {(["semua", "manusia"] as const).map((f) => (
            <Button key={f} size="sm" variant={filter === f ? "primary" : "ghost"} onClick={() => setFilter(f)}>
              {f === "semua" ? "Semua" : "Perlu admin"}
            </Button>
          ))}
        </div>
        <Card className="divide-y divide-line overflow-hidden">
          {!contacts.length && (
            <Empty
              icon={<Smartphone className="size-6" />}
              title={filter === "manusia" ? "Tidak ada yang menunggu admin" : "Belum ada chat masuk"}
              hint={filter === "manusia" ? undefined : "Chat pelanggan ke nomor bot akan muncul di sini."}
            />
          )}
          {contacts.map((c) => (
            <button
              key={c.id}
              onClick={() => onSelect(c.id)}
              className={`block w-full px-3.5 py-3 text-left transition hover:bg-surface-2 ${selected === c.id ? "bg-surface-2" : ""}`}
            >
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{contactLabel(c)}</span>
                {c.last_message_at && <span className="shrink-0 text-[11px] text-muted">{fmtWhen(c.last_message_at)}</span>}
              </div>
              <div className="mt-0.5 flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-xs text-muted">{c.last_preview ?? ""}</span>
                {c.mode === "manusia" && <Badge tone="warn">Perlu admin</Badge>}
                {c.mode === "bot" && pausedNow(c, overview.now) && <Badge>Bot diam</Badge>}
                {c.unread > 0 && <span className="rounded-full bg-accent px-1.5 text-[10px] font-semibold text-white">{c.unread}</span>}
              </div>
            </button>
          ))}
        </Card>
      </div>

      <div className={selected ? "" : "max-md:hidden"}>
        {selected ? (
          <Thread key={selected} id={selected} now={overview.now} onBack={() => onSelect(null)} onChanged={onChanged} />
        ) : (
          <Card>
            <Empty icon={<Bot className="size-6" />} title="Pilih percakapan" hint="Isi chat, alasan dioper, dan tombol Bot/Manusia ada di sini." />
          </Card>
        )}
      </div>
    </div>
  );
}

function Thread({ id, now, onBack, onChanged }: { id: number; now: string; onBack: () => void; onChanged: () => void }) {
  const toast = useToast();
  const { data, error, reload } = useLoad(() => api<{ contact: Contact; messages: Message[] }>(`/wa/contacts/${id}`), [id]);
  const [switching, setSwitching] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setInterval(reload, 10_000);
    return () => clearInterval(t);
  }, [reload]);
  // Gulir kotak chat saja (bukan seluruh halaman) ke pesan terbaru.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [data?.messages.length]);
  // Membuka percakapan menandai pesan terbaca: segarkan badge di daftar.
  useEffect(() => {
    if (data) onChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!data]);

  if (error) return <Empty title="Gagal memuat percakapan" hint={error} />;
  if (!data) return <Spinner />;
  const c = data.contact;

  const setMode = async (mode: "bot" | "manusia") => {
    setSwitching(true);
    try {
      await api(`/wa/contacts/${c.id}/mode`, { body: { mode } });
      toast.ok(mode === "bot" ? "Bot aktif lagi untuk kontak ini" : "Bot diam, kamu yang membalas");
      reload();
      onChanged();
    } catch (e) {
      toast.error(e);
    } finally {
      setSwitching(false);
    }
  };

  return (
    <Card className="flex max-h-[75dvh] min-h-[420px] flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <button onClick={onBack} className="-ml-1 rounded-md p-1 text-muted hover:bg-surface-2 md:hidden" aria-label="Kembali">
          <ArrowLeft className="size-4" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{contactLabel(c)}</p>
          <p className="truncate text-xs text-muted">
            {c.phone ? `+${c.phone}` : c.jid}
            {c.phone && (
              <a href={`https://wa.me/${c.phone}`} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-0.5 text-accent hover:underline">
                Balas di WA <ExternalLink className="size-3" />
              </a>
            )}
          </p>
        </div>
        <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label="Siapa yang membalas">
          {(["bot", "manusia"] as const).map((m) => (
            <button
              key={m}
              disabled={switching || c.mode === m}
              onClick={() => setMode(m)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition ${c.mode === m ? "bg-slate-700 text-white" : "text-muted hover:text-fg"}`}
            >
              {m === "bot" ? <Bot className="size-3.5" /> : <UserRound className="size-3.5" />}
              {m === "bot" ? "Bot" : "Manusia"}
            </button>
          ))}
        </div>
      </div>

      {c.mode === "manusia" && (
        <div className="border-b border-line bg-warn-soft px-4 py-2 text-xs text-warn">
          Dioper ke admin{c.handoff_reason ? `: ${c.handoff_reason}` : ""}. Bot diam sampai kamu tekan <b>Bot</b>. Balas pelanggan dari HP dengan nomor bot.
        </div>
      )}
      {c.mode === "bot" && pausedNow(c, now) && (
        <div className="border-b border-line bg-surface-2 px-4 py-2 text-xs text-muted">
          Kamu baru membalas dari HP, jadi bot diam sampai {hhmm(c.paused_until!)}. Tekan <b>Manusia</b> kalau mau bot diam terus.
        </div>
      )}

      <div ref={scroller} className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
        {data.messages.map((m) =>
          m.author === "sistem" ? (
            <p key={m.id} className="text-center text-[11px] text-muted">
              {m.body} · {hhmm(m.created_at)}
            </p>
          ) : (
            <div key={m.id} className={`flex ${m.direction === "in" ? "justify-start" : "justify-end"}`}>
              <div
                className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm ${
                  m.direction === "in" ? "bg-surface-2" : m.author === "bot" ? "border border-accent/30 bg-accent-soft" : "bg-ok-soft"
                }`}
              >
                {m.body}
                <span className="mt-1 block text-right text-[10px] text-muted">
                  {m.author === "bot" ? "Bot · " : m.author === "admin" ? "Admin · " : ""}
                  {fmtWhen(m.created_at)}
                </span>
              </div>
            </div>
          ),
        )}
      </div>
      <p className="border-t border-line px-4 py-2 text-[11px] text-muted">
        Membalas dari website menyusul di Fase 2. Sekarang balas dari HP; bot otomatis diam untuk kontak ini.
      </p>
    </Card>
  );
}

// ------------------------------------------------------------------ Basis pengetahuan

function KnowledgeBase() {
  const toast = useToast();
  const { data, error, reload } = useLoad(
    () => api<{ items: Knowledge[]; categories: Record<Category, string> }>("/wa/knowledge"),
    [],
  );
  const [editing, setEditing] = useState<Partial<Knowledge> | null>(null);

  if (error) return <Empty title="Gagal memuat basis pengetahuan" hint={error} />;
  if (!data) return <Spinner />;
  const cats = Object.keys(data.categories) as Category[];
  const activeCount = data.items.filter((k) => k.active).length;

  const toggle = async (k: Knowledge) => {
    try {
      await api(`/wa/knowledge/${k.id}`, { method: "PATCH", body: { active: !k.active } });
      reload();
    } catch (e) {
      toast.error(e);
    }
  };
  const remove = async (k: Knowledge) => {
    if (!confirm(`Hapus "${k.title}"?`)) return;
    try {
      await api(`/wa/knowledge/${k.id}`, { method: "DELETE" });
      toast.ok("Dihapus");
      reload();
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <>
      <div className="mb-4 rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">
        Bot hanya menjawab dari entri yang <b>aktif</b>. Harga, stok, atau info yang tidak tertulis di sini tidak akan dikarang: bot bilang admin akan
        mengonfirmasi lalu mengoper chat ke kamu. {activeCount === 0 && <b className="text-warn">Belum ada entri aktif, jadi semua chat dioper ke admin.</b>}
      </div>
      {cats.map((cat) => {
        const items = data.items.filter((k) => k.category === cat);
        return (
          <section key={cat} className="mb-6">
            <SectionTitle
              action={
                <Button size="sm" onClick={() => setEditing({ category: cat, active: 1 })}>
                  <Plus className="size-3.5" /> Tambah
                </Button>
              }
            >
              {data.categories[cat]}
            </SectionTitle>
            <p className="-mt-2 mb-2 text-xs text-muted">{CATEGORY_HINT[cat]}</p>
            {!items.length ? (
              <Card className="px-4 py-3 text-xs text-muted">Belum ada.</Card>
            ) : (
              <div className="space-y-2">
                {items.map((k) => (
                  <Card key={k.id} className={`p-3.5 ${k.active ? "" : "opacity-60"}`}>
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">
                          {k.title} {!k.active && <Badge>Nonaktif</Badge>}
                        </p>
                        <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-xs text-muted">{k.content}</p>
                      </div>
                      <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted">
                        <input type="checkbox" checked={!!k.active} onChange={() => toggle(k)} /> Aktif
                      </label>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(k)} aria-label="Ubah">
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => remove(k)} aria-label="Hapus">
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </section>
        );
      })}
      {editing && <KnowledgeModal item={editing} categories={data.categories} onClose={() => setEditing(null)} onSaved={reload} />}
    </>
  );
}

function KnowledgeModal({
  item,
  categories,
  onClose,
  onSaved,
}: {
  item: Partial<Knowledge>;
  categories: Record<Category, string>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState({
    category: item.category ?? "produk",
    title: item.title ?? "",
    content: item.content ?? "",
    active: item.active === undefined ? true : !!item.active,
  });
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      if (item.id) await api(`/wa/knowledge/${item.id}`, { method: "PATCH", body: form });
      else await api("/wa/knowledge", { body: form });
      toast.ok("Tersimpan");
      onSaved();
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={item.id ? "Ubah entri" : "Entri baru"}
      onClose={onClose}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" loading={saving} disabled={!form.title.trim() || !form.content.trim()} onClick={save}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Kategori" hint={CATEGORY_HINT[form.category]}>
          <select className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as Category })}>
            {(Object.keys(categories) as Category[]).map((c) => (
              <option key={c} value={c}>
                {categories[c]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Judul">
          <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="mis. Erojan 60 kapsul" />
        </Field>
        <Field label="Isi" hint="Tulis apa adanya. Bot tidak akan menambah klaim atau angka di luar yang tertulis.">
          <textarea
            className="input min-h-56 font-mono text-[13px] leading-relaxed"
            value={form.content}
            onChange={(e) => setForm({ ...form, content: e.target.value })}
            placeholder={"Harga: Rp150.000 / botol\nIsi: 60 kapsul\nAturan pakai (sesuai label): …"}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
          Aktif (dipakai bot untuk menjawab)
        </label>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Pengaturan & coba bot

function Settings({ config, onSaved }: { config: Config; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState(config);
  const [saving, setSaving] = useState(false);
  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(config), [form, config]);

  const save = async () => {
    setSaving(true);
    try {
      await api("/wa/config", { body: form });
      toast.ok("Pengaturan disimpan");
      onSaved();
    } catch (e) {
      toast.error(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section>
        <SectionTitle>Pengaturan bot</SectionTitle>
        <Card className="space-y-4 p-4">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
            Bot membalas chat pelanggan
          </label>
          <Field label="Bot diam setelah kamu membalas dari HP (jam)" hint="Kalau kamu membalas pelanggan dari HP dengan nomor bot, bot diam untuk kontak itu selama ini.">
            <input
              type="number"
              min={0.5}
              max={72}
              step={0.5}
              className="input w-32"
              value={form.pauseHours}
              onChange={(e) => setForm({ ...form, pauseHours: Number(e.target.value) })}
            />
          </Field>
          <Field label="Pesan saat dioper ke admin" hint="Dikirim ke pelanggan saat bot menyerahkan chat ke kamu.">
            <textarea className="input min-h-24" value={form.handoffMessage} onChange={(e) => setForm({ ...form, handoffMessage: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2">
            {dirty && (
              <Button variant="ghost" onClick={() => setForm(config)}>
                Batal
              </Button>
            )}
            <Button variant="primary" loading={saving} disabled={!dirty} onClick={save}>
              Simpan
            </Button>
          </div>
        </Card>
      </section>
      <TestBot />
    </div>
  );
}

function TestBot() {
  const toast = useToast();
  const [turns, setTurns] = useState<{ role: "user" | "bot"; content: string; note?: string }[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    const history = turns.map((t) => ({ role: t.role === "user" ? "user" : "assistant", content: t.content }));
    setTurns((t) => [...t, { role: "user", content: text }]);
    setInput("");
    setSending(true);
    try {
      const r = await api<{ reply: string | null; handoff: string | null }>("/wa/test", { body: { text, history } });
      setTurns((t) => [...t, { role: "bot", content: r.reply ?? "(tidak membalas)", note: r.handoff ? `Akan dioper ke admin: ${r.handoff}` : undefined }]);
    } catch (e) {
      toast.error(e);
    } finally {
      setSending(false);
    }
  };

  return (
    <section>
      <SectionTitle action={turns.length > 0 && <Button size="sm" variant="ghost" onClick={() => setTurns([])}>Ulangi</Button>}>
        Coba bot
      </SectionTitle>
      <Card className="flex min-h-80 flex-col">
        <div className="flex-1 space-y-2 px-4 py-3">
          {!turns.length && (
            <p className="py-6 text-center text-xs text-muted">
              Tulis seperti pelanggan, mis. "kak harganya berapa?". Memakai basis pengetahuan aktif yang sama, tapi tidak dikirim ke WhatsApp dan tidak disimpan.
            </p>
          )}
          {turns.map((t, i) => (
            <div key={i} className={`flex ${t.role === "user" ? "justify-start" : "justify-end"}`}>
              <div className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ${t.role === "user" ? "bg-surface-2" : "border border-accent/30 bg-accent-soft"}`}>
                {t.content}
                {t.note && <span className="mt-1 block text-[11px] font-medium text-warn">{t.note}</span>}
              </div>
            </div>
          ))}
          {sending && <p className="text-right text-xs text-muted">Bot sedang mengetik…</p>}
        </div>
        <form
          className="flex gap-2 border-t border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <input className="input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Pesan pelanggan…" />
          <Button variant="primary" type="submit" disabled={!input.trim()} loading={sending} aria-label="Kirim">
            <ArrowUp className="size-4" />
          </Button>
        </form>
      </Card>
    </section>
  );
}
