import React, { useState } from 'react';
import {
  Play,
  Brain,
  ShieldAlert,
  Database,
  Activity,
  ArrowRight,
  Sparkles,
} from 'lucide-react';

const NODES = [
  {
    id: 'sentiment',
    step: '01',
    title: 'Sentiment Analysis',
    shortDesc: 'Detects POSITIVE, NEUTRAL, or NEGATIVE tone before qualification.',
    tag: 'Pre-Node',
    icon: Activity,
    iconBg: 'bg-blue-600',
    accentBorder: 'border-blue-500/40 ring-2 ring-blue-500/20',
    specTitle: 'sentiment_analysis_node',
    specSummary:
      'Isolates caller emotional tone first so downstream evaluation does not conflate politeness with buying intent.',
    stack: 'Structured LLM (SentimentResult) → Single-word prompt → _heuristic_sentiment',
  },
  {
    id: 'evaluate',
    step: '02',
    title: 'Lead Evaluation',
    shortDesc: 'Scores QUALIFIED / NOT_INTERESTED + numeric confidence (0.0–1.0).',
    tag: '3-Layer Resilience',
    icon: Brain,
    iconBg: 'bg-indigo-600',
    accentBorder: 'border-indigo-500/40 ring-2 ring-indigo-500/20',
    specTitle: 'evaluation_node',
    specSummary:
      'Runs triple-layer extraction: Pydantic schema binding, raw JSON regex extraction + fast 8B retry, then domain heuristic cues.',
    stack: 'Groq llama-3.3-70b-versatile / OpenAI → llama-3.1-8b-instant JSON → Heuristics',
  },
  {
    id: 'confidence',
    step: '03',
    title: 'Confidence Gate',
    shortDesc: 'Routes uncertain outcomes (< 0.60) to NEEDS_REVIEW human queue.',
    tag: 'HITL Guard',
    icon: ShieldAlert,
    iconBg: 'bg-amber-500',
    accentBorder: 'border-amber-500/40 ring-2 ring-amber-500/20',
    specTitle: 'route_after_evaluation → confidence_check_node',
    specSummary:
      'Deterministic conditional edge checks confidence_score < 0.60 and intercepts ambiguous transcripts for supervisor review.',
    stack: 'Conditional Graph Edge (Score < 0.60 → Override to NEEDS_REVIEW)',
  },
  {
    id: 'persist',
    step: '04',
    title: 'State & Live Sync',
    shortDesc: 'Writes MongoDB status + reasoning and pushes WebSocket update.',
    tag: 'Auto-Sync',
    icon: Database,
    iconBg: 'bg-emerald-600',
    accentBorder: 'border-emerald-500/40 ring-2 ring-emerald-500/20',
    specTitle: 'state_update_node + manager.broadcast',
    specSummary:
      'Persists final status, confidence, sentiment, and review_notes to customers and call_logs, then broadcasts live UI updates.',
    stack: 'MongoDB Motor Async + FastAPI /api/ws/leads WebSocket',
  },
];

const PipelineVisualizer = () => {
  const [selectedNodeId, setSelectedNodeId] = useState('evaluate');
  const activeNode = NODES.find((n) => n.id === selectedNodeId) || NODES[0];

  return (
    <div className="w-full v-surface-muted rounded-2xl p-4 sm:p-5 space-y-4">
      {/* Top Flow Strip (Scrollable gracefully on narrow mobile, responsive grid on desktop) */}
      <div className="overflow-x-auto custom-scrollbar pb-1">
        <div className="min-w-[740px] flex items-center justify-between gap-2.5">
          {/* START Token */}
          <div className="flex flex-col items-center shrink-0 px-1">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-slate-800 to-slate-900 border border-white/15 flex items-center justify-center shadow-sm">
              <Play className="w-4 h-4 text-white ml-0.5" />
            </div>
            <span className="text-[10px] font-semibold v-text-muted mt-1.5 tracking-wider">
              START
            </span>
          </div>

          {NODES.map((node) => {
            const Icon = node.icon;
            const isSelected = node.id === selectedNodeId;
            return (
              <React.Fragment key={node.id}>
                <ArrowRight className="w-4 h-4 v-text-muted shrink-0 opacity-60" />

                <button
                  type="button"
                  onClick={() => setSelectedNodeId(node.id)}
                  className={`flex-1 min-w-[150px] text-left p-3.5 rounded-2xl v-surface-elevated transition-all cursor-pointer relative ${
                    isSelected
                      ? node.accentBorder
                      : 'hover:border-blue-400/40 opacity-90 hover:opacity-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <div
                      className={`w-8 h-8 rounded-xl ${node.iconBg} flex items-center justify-center text-white shadow-xs`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full v-surface-muted v-text-muted uppercase tracking-wider">
                      {node.tag}
                    </span>
                  </div>
                  <h4 className="font-semibold v-text-primary text-xs sm:text-sm tracking-tight">
                    {node.step}. {node.title}
                  </h4>
                  <p className="text-[11px] v-text-muted mt-1 leading-snug line-clamp-2">
                    {node.shortDesc}
                  </p>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Selected Node Interactive Inspector */}
      <div className="v-surface-elevated rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            <span className="text-xs font-semibold font-mono v-text-primary truncate">
              {activeNode.specTitle}
            </span>
          </div>
          <p className="text-xs v-text-secondary leading-relaxed">
            {activeNode.specSummary}
          </p>
        </div>

        <div className="sm:max-w-xs shrink-0 px-3 py-2 rounded-xl v-code-box text-[11px] font-mono v-text-secondary">
          {activeNode.stack}
        </div>
      </div>
    </div>
  );
};

export default PipelineVisualizer;
