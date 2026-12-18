/**
 * A tiny, curated documentation index for the libraries pre-installed in the
 * sandbox template. search_docs does keyword scoring over these snippets, so
 * the agent gets accurate, version-matched examples without web access.
 */
interface DocEntry {
  id: string;
  title: string;
  tags: string[];
  body: string;
}

const DOCS: DocEntry[] = [
  {
    id: "router-setup",
    title: "react-router-dom v6: routes and navigation",
    tags: ["router", "routing", "route", "navigate", "link", "pages", "react-router"],
    body: `import { BrowserRouter, Routes, Route, Link, NavLink, useNavigate, Navigate, useParams } from "react-router-dom";

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/items/:id" element={<ItemPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
// Protected route
function RequireAuth({ children }: { children: JSX.Element }) {
  const user = useAuth((s) => s.user);
  return user ? children : <Navigate to="/login" replace />;
}
// NavLink active styling: <NavLink className={({ isActive }) => isActive ? "font-semibold" : ""} to="/">Home</NavLink>`,
  },
  {
    id: "recharts-line",
    title: "recharts: responsive line, bar and pie charts",
    tags: ["chart", "charts", "graph", "recharts", "line", "bar", "pie", "analytics", "dashboard"],
    body: `import { ResponsiveContainer, LineChart, Line, BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from "recharts";

<div className="h-72 w-full">
  <ResponsiveContainer width="100%" height="100%">
    <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
      <CartesianGrid strokeDasharray="3 3" className="stroke-slate-200" />
      <XAxis dataKey="date" tick={{ fontSize: 12 }} />
      <YAxis tick={{ fontSize: 12 }} />
      <Tooltip />
      <Line type="monotone" dataKey="amount" stroke="#6366f1" strokeWidth={2} dot={false} />
    </LineChart>
  </ResponsiveContainer>
</div>
// The parent MUST have an explicit height or ResponsiveContainer renders nothing.
// Pie: <Pie data={d} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80}>{d.map((e, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie>`,
  },
  {
    id: "zustand-persist",
    title: "zustand: global store persisted to localStorage",
    tags: ["state", "store", "zustand", "persist", "localstorage", "global"],
    body: `import { create } from "zustand";
import { persist } from "zustand/middleware";

interface Expense { id: string; title: string; amount: number; category: string; date: string }
interface ExpenseState {
  expenses: Expense[];
  add: (e: Omit<Expense, "id">) => void;
  remove: (id: string) => void;
}
export const useExpenses = create<ExpenseState>()(
  persist(
    (set) => ({
      expenses: [],
      add: (e) => set((s) => ({ expenses: [...s.expenses, { ...e, id: crypto.randomUUID() }] })),
      remove: (id) => set((s) => ({ expenses: s.expenses.filter((x) => x.id !== id) })),
    }),
    { name: "expenses" },
  ),
);`,
  },
  {
    id: "auth-local",
    title: "Client-side auth service (localStorage) with zustand",
    tags: ["auth", "login", "signup", "register", "logout", "session", "user"],
    body: `// src/lib/auth.ts — swap for a real API later
import { create } from "zustand";
import { persist } from "zustand/middleware";
type User = { id: string; email: string; name: string };
type Stored = User & { passwordHash: string };
async function hash(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
const users = (): Stored[] => JSON.parse(localStorage.getItem("users") ?? "[]");
export const useAuth = create<{ user: User | null; login(e: string, p: string): Promise<void>; signup(n: string, e: string, p: string): Promise<void>; logout(): void }>()(
  persist((set) => ({
    user: null,
    async signup(name, email, password) {
      if (users().some((u) => u.email === email)) throw new Error("Email already registered");
      const u = { id: crypto.randomUUID(), name, email, passwordHash: await hash(password) };
      localStorage.setItem("users", JSON.stringify([...users(), u]));
      set({ user: { id: u.id, name, email } });
    },
    async login(email, password) {
      const h = await hash(password);
      const u = users().find((x) => x.email === email && x.passwordHash === h);
      if (!u) throw new Error("Invalid email or password");
      set({ user: { id: u.id, name: u.name, email: u.email } });
    },
    logout: () => set({ user: null }),
  }), { name: "session" }),
);`,
  },
  {
    id: "lucide",
    title: "lucide-react icons",
    tags: ["icon", "icons", "lucide"],
    body: `import { Plus, Trash2, Search, LogOut, Wallet, BarChart3, Settings, Moon, Sun } from "lucide-react";
<Plus className="h-4 w-4" aria-hidden />
// Icons accept size, strokeWidth, className. Use aria-label on icon-only buttons.`,
  },
  {
    id: "tailwind-dark",
    title: "Tailwind: dark mode, layout and common UI patterns",
    tags: ["tailwind", "dark", "theme", "layout", "sidebar", "css", "style", "responsive"],
    body: `// tailwind.config.js uses darkMode: "class". Toggle with document.documentElement.classList.toggle("dark").
// Sidebar layout:
<div className="flex min-h-screen bg-slate-50 dark:bg-slate-950">
  <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white p-4 md:block dark:border-slate-800 dark:bg-slate-900">...</aside>
  <main className="flex-1 p-6">...</main>
</div>
// Card: rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900
// Button: inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-50`,
  },
  {
    id: "forms",
    title: "Controlled forms with validation",
    tags: ["form", "input", "validation", "submit", "field"],
    body: `const [form, setForm] = useState({ title: "", amount: "" });
const [error, setError] = useState<string | null>(null);
function onSubmit(e: React.FormEvent) {
  e.preventDefault();
  const amount = Number(form.amount);
  if (!form.title.trim()) return setError("Title is required");
  if (!Number.isFinite(amount) || amount <= 0) return setError("Amount must be a positive number");
  setError(null);
  add({ title: form.title.trim(), amount, category: "General", date: new Date().toISOString() });
  setForm({ title: "", amount: "" });
}
<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full rounded-lg border px-3 py-2" />`,
  },
  {
    id: "date-fns",
    title: "date-fns formatting and grouping",
    tags: ["date", "time", "format", "month", "week", "date-fns"],
    body: `import { format, parseISO, startOfMonth, isSameMonth, subDays } from "date-fns";
format(parseISO(iso), "dd MMM yyyy"); // 05 Mar 2026
// Group by month: const key = format(parseISO(e.date), "yyyy-MM");`,
  },
];

export function searchDocs(query: string, limit = 3): string {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter((t) => t.length > 1);
  const scored = DOCS.map((d) => {
    const hay = `${d.title} ${d.tags.join(" ")}`.toLowerCase();
    const body = d.body.toLowerCase();
    let score = 0;
    for (const t of terms) {
      if (d.tags.includes(t)) score += 5;
      if (hay.includes(t)) score += 2;
      if (body.includes(t)) score += 1;
    }
    return { d, score };
  })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  if (scored.length === 0) return "No matching docs. Available topics: " + DOCS.map((d) => d.title).join("; ");
  return scored.map(({ d }) => `### ${d.title}\n${d.body}`).join("\n\n");
}
