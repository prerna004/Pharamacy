import React, { useState } from 'react';
import { Bot, Send, X } from 'lucide-react';
import { apiRequest } from '../lib/api';

interface CopilotReply {
  answer: string;
  dataPoints: Record<string, unknown>[];
  recommendedAction: string;
  providerMode: string;
}

const SAMPLE_PROMPTS = [
  'Which medicines are running low?',
  'Which batches expire soon?',
  'Which prescriptions require review?',
  'Which distributor offers the best scheme?',
];

export function AiCopilotDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [reply, setReply] = useState<CopilotReply | null>(null);
  const [error, setError] = useState('');

  if (!open) return null;

  const ask = async (qText: string) => {
    const trimmed = qText.trim();
    if (!trimmed) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<CopilotReply>('/agents/copilot/ask', {
        method: 'POST',
        body: JSON.stringify({ question: trimmed }),
      });
      setReply(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to query AI Copilot.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <div>
              <h2 className="text-sm font-semibold">Operational AI Copilot</h2>
              <p className="text-[11px] text-slate-500">Grounded strictly in authorized store records</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 p-4 overflow-y-auto space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setQuestion(p);
                  void ask(p);
                }}
                className="text-xs px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
              >
                {p}
              </button>
            ))}
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {loading && <div className="text-xs text-slate-500">Querying store records...</div>}

          {reply && !loading && (
            <div className="space-y-3">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 mb-1">
                  Mode: {reply.providerMode.replace(/_/g, ' ')}
                </div>
                <p className="text-sm leading-relaxed">{reply.answer}</p>
              </div>

              <div className="p-3 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900">
                <div className="text-xs font-semibold text-teal-800 dark:text-teal-300 mb-1">Recommended Next Action</div>
                <p className="text-xs text-teal-900 dark:text-teal-200">{reply.recommendedAction}</p>
              </div>

              {reply.dataPoints.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-slate-500 mb-1.5">Supporting Database Records</div>
                  <div className="space-y-1.5">
                    {reply.dataPoints.map((dp, idx) => (
                      <pre
                        key={idx}
                        className="text-[11px] p-2 rounded bg-slate-100 dark:bg-slate-800 overflow-x-auto"
                      >
                        {JSON.stringify(dp, null, 2)}
                      </pre>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
          className="p-3 border-t border-slate-200 dark:border-slate-800 flex gap-2"
        >
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about stock, expiry, schemes, or Rx..."
            className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-3 py-2 rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
