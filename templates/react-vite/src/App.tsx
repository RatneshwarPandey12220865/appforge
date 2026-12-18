import { Sparkles } from "lucide-react";

export default function App() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 to-indigo-50 p-6">
      <div className="max-w-md text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-lg">
          <Sparkles className="h-6 w-6" aria-hidden />
        </div>
        <h1 className="text-2xl font-semibold text-slate-900">Your app will appear here</h1>
        <p className="mt-2 text-slate-600">Describe what you want to build in the chat and AppForge will write it.</p>
      </div>
    </main>
  );
}
