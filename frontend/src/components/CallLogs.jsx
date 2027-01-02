import { useState, useEffect, useCallback } from 'react';
import { getCallLogs, reEvaluateCallLog } from '../api';
import {
  ScrollText,
  AlertCircle,
  Clock,
  ChevronDown,
  ChevronUp,
  User,
  Bot,
  Building2,
  MessageSquareText,
  Search,
  Sparkles,
  Copy,
  Check,
  RefreshCw,
  Phone,
  Loader2,
  Volume2,
  GitBranch,
  Tag,
} from 'lucide-react';
import SelectMenu from './SelectMenu';

const parseTranscriptTurns = (transcript = '') => {
  if (!transcript || !transcript.trim()) return null;
  const lines = transcript
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const turns = [];
  for (const line of lines) {
    const match = line.match(
      /^(AI|Assistant|Bot|Agent|User|Customer|Prospect|Human)\s*:\s*(.*)$/i
    );
    if (match) {
      const speakerRaw = match[1].toLowerCase();
      const isAi = ['ai', 'assistant', 'bot', 'agent'].includes(speakerRaw);
      turns.push({
        speaker: isAi ? 'AI Agent' : 'Prospect',
        isAi,
        text: match[2],
      });
    } else if (turns.length > 0) {
      turns[turns.length - 1].text += ` ${line}`;
    } else {
      return null;
    }
  }
  return turns.length > 0 ? turns : null;
};

const formatCallDuration = (seconds) => {
  if (seconds === undefined || seconds === null) return null;
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
};

const CallLogs = ({
  companies = [],
  selectedCompanyId = '',
  onSelectCompany,
  globalSearch = '',
  lastWsEvent = null,
}) => {
  const [callLogs, setCallLogs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedKey, setSelectedKey] = useState(null);
  const [expandedMobileKey, setExpandedMobileKey] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState('ALL');
  const [sentimentFilter, setSentimentFilter] = useState('ALL');
  const [copiedId, setCopiedId] = useState(null);
  const [reEvaluatingId, setReEvaluatingId] = useState(null);

  const fetchCallLogs = useCallback(async (companyId) => {
    if (!companyId) return;
    setLoading(true);
    setError('');
    try {
      const data = await getCallLogs(companyId);
      setCallLogs(data.call_logs || []);
    } catch {
      setCallLogs([]);
      setError('Unable to fetch call logs right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedCompanyId) return undefined;
    const id = requestAnimationFrame(() => {
      fetchCallLogs(selectedCompanyId);
    });
    return () => cancelAnimationFrame(id);
  }, [selectedCompanyId, fetchCallLogs]);

  // Live refresh on shared WebSocket lead_updated event
  useEffect(() => {
    if (!lastWsEvent || !selectedCompanyId) return undefined;
    if (!lastWsEvent.company_id || lastWsEvent.company_id === selectedCompanyId) {
      const id = requestAnimationFrame(() => {
        fetchCallLogs(selectedCompanyId);
      });
      return () => cancelAnimationFrame(id);
    }
    return undefined;
  }, [lastWsEvent, selectedCompanyId, fetchCallLogs]);

  const getOutcomeBadge = (outcome) => {
    const config = {
      QUALIFIED: 'bg-emerald-500/12 text-emerald-600 border-emerald-500/25',
      NOT_INTERESTED: 'bg-rose-500/12 text-rose-600 border-rose-500/25',
      NEEDS_REVIEW: 'bg-amber-500/12 text-amber-600 border-amber-500/30',
      PENDING_EVALUATION: 'bg-blue-500/12 text-blue-600 border-blue-500/25 animate-pulse',
      FAILED: 'bg-orange-500/12 text-orange-600 border-orange-500/25',
    };
    return config[outcome] || 'v-surface-muted v-text-secondary border-slate-500/20';
  };

  const handleCopyTranscript = (text, logId) => {
    navigator.clipboard.writeText(text);
    setCopiedId(logId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleReEvaluate = async (log) => {
    if (!log?._id) return;
    setReEvaluatingId(log._id);
    try {
      const data = await reEvaluateCallLog(log._id);
      if (data?.call_log) {
        setCallLogs((prev) =>
          prev.map((item) => (item._id === log._id ? data.call_log : item))
        );
      }
    } catch (err) {
      setError(err.response?.data?.detail || 'Re-analysis failed. Try again.');
    } finally {
      setReEvaluatingId(null);
    }
  };

  const activeQuery = (searchTerm || globalSearch || '').trim().toLowerCase();

  const filteredLogs = callLogs.filter((log) => {
    const matchesSearch =
      !activeQuery ||
      (log.customer_name && log.customer_name.toLowerCase().includes(activeQuery)) ||
      (log.phone_number && log.phone_number.toLowerCase().includes(activeQuery)) ||
      (log.transcript && log.transcript.toLowerCase().includes(activeQuery)) ||
      (log.summary && log.summary.toLowerCase().includes(activeQuery)) ||
      (log.vapi_call_id && log.vapi_call_id.toLowerCase().includes(activeQuery));

    const matchesOutcome = outcomeFilter === 'ALL' || log.outcome === outcomeFilter;
    const matchesSentiment =
      sentimentFilter === 'ALL' || log.sentiment === sentimentFilter;
    return matchesSearch && matchesOutcome && matchesSentiment;
  });

  const getLogKey = (log, index) => log._id || log.vapi_call_id || `log-${index}`;
  const selectedLog =
    filteredLogs.find((log, i) => getLogKey(log, i) === selectedKey) ||
    filteredLogs[0] ||
    null;

  const renderCallDetail = (log, logKey) => {
    const turns = parseTranscriptTurns(log.transcript);
    const durationText = formatCallDuration(log.duration_seconds);

    return (
      <div className="space-y-4">
        {/* Call Metadata Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b v-border">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-orange-500/15 via-amber-500/15 to-rose-500/15 border v-border flex items-center justify-center text-orange-600 font-semibold text-sm uppercase shrink-0">
              {log.customer_name ? log.customer_name.charAt(0) : <User className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-sm sm:text-base font-semibold v-text-primary truncate">
                {log.customer_name || 'Prospect Call'}
              </h3>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] v-text-muted font-mono mt-0.5">
                <span className="flex items-center gap-1">
                  <Phone className="w-3 h-3" />
                  {log.phone_number || 'Direct Lead'}
                </span>
                {log.vapi_call_id && (
                  <span className="truncate max-w-[160px]" title={log.vapi_call_id}>
                    ID: {log.vapi_call_id.slice(0, 12)}
                  </span>
                )}
                {durationText && (
                  <span className="flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {durationText}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {log._id && (
              <button
                type="button"
                onClick={() => handleReEvaluate(log)}
                disabled={reEvaluatingId === log._id}
                title="Re-run 5-node LangGraph Sentiment & Confidence Scoring"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-semibold v-input v-text-secondary hover:text-indigo-500 transition-colors disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3 h-3 ${
                    reEvaluatingId === log._id ? 'animate-spin text-indigo-500' : ''
                  }`}
                />
                {reEvaluatingId === log._id ? 'Analyzing...' : 'Re-analyze'}
              </button>
            )}
            <span
              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${getOutcomeBadge(
                log.outcome
              )}`}
            >
              {log.outcome || 'PENDING'}
            </span>
          </div>
        </div>

        {/* Optional Audio Recording Player */}
        {log.recording_url && (
          <div className="v-surface-muted rounded-xl p-3 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold v-text-primary shrink-0">
              <Volume2 className="w-4 h-4 text-orange-500" />
              Call Audio
            </div>
            <audio controls src={log.recording_url} className="w-full h-8" />
          </div>
        )}

        {/* Sentiment Polarity & Evidence score Diagnostics */}
        {(log.sentiment || log.confidence_score != null) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {log.sentiment && (
              <div className="v-surface-muted rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] v-text-muted uppercase tracking-wider font-semibold">
                    Sentiment Polarity
                  </p>
                  {log.sentiment_trajectory && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full v-surface-elevated v-text-muted uppercase">
                      {log.sentiment_trajectory}
                    </span>
                  )}
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <p
                    className={`text-sm font-semibold ${
                      log.sentiment === 'POSITIVE'
                        ? 'text-emerald-600'
                        : log.sentiment === 'NEGATIVE'
                        ? 'text-rose-600'
                        : 'v-text-secondary'
                    }`}
                  >
                    {log.tone_label ||
                      (log.sentiment === 'POSITIVE'
                        ? 'Positive Tone'
                        : log.sentiment === 'NEGATIVE'
                        ? 'Negative Tone'
                        : 'Neutral Tone')}
                  </p>
                  {log.sentiment_score !== undefined && (
                    <span className="text-xs font-mono font-semibold v-text-primary tabular-nums">
                      {log.sentiment_score >= 0 ? '+' : ''}
                      {Number(log.sentiment_score).toFixed(2)}
                    </span>
                  )}
                </div>
                {log.sentiment_score !== undefined && (
                  <div className="h-1.5 bg-slate-500/20 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        log.sentiment === 'POSITIVE'
                          ? 'bg-emerald-500'
                          : log.sentiment === 'NEGATIVE'
                          ? 'bg-rose-500'
                          : 'bg-slate-400'
                      }`}
                      style={{
                        width: `${Math.round(((Number(log.sentiment_score) + 1) / 2) * 100)}%`,
                      }}
                    />
                  </div>
                )}
                {log.sentiment_explanation && (
                  <p className="text-[11px] v-text-muted leading-snug">
                    {log.sentiment_explanation}
                  </p>
                )}
              </div>
            )}

            {log.confidence_score != null && (
              <div className="v-surface-muted rounded-xl p-3.5 space-y-2">
                <div className="flex justify-between items-center">
                  <p className="text-[10px] v-text-muted uppercase tracking-wider font-semibold">
                    Evidence score
                  </p>
                  <div className="flex items-center gap-1.5">
                    {log.confidence_tier && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full v-surface-elevated v-text-muted">
                        {log.confidence_tier}
                      </span>
                    )}
                    <span className="text-xs font-semibold v-text-primary tabular-nums">
                      {(log.confidence_score * 100).toFixed(0)}%
                    </span>
                  </div>
                </div>
                <div className="h-2 bg-slate-500/20 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      log.confidence_score >= 0.8
                        ? 'bg-emerald-500'
                        : log.confidence_score >= 0.6
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                    }`}
                    style={{
                      width: `${Math.min(
                        Math.max(log.confidence_score * 100, 5),
                        100
                      )}%`,
                    }}
                  />
                </div>
                {log.score_breakdown && Object.keys(log.score_breakdown).length > 0 && (
                  <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                    {[
                      ['intent_clarity', 'Intent'],
                      ['engagement_depth', 'Depth'],
                      ['rubric_alignment', 'Rubric'],
                      ['sentiment_alignment', 'Tone'],
                    ].map(([k, lbl]) => {
                      const v = log.score_breakdown[k];
                      if (v === undefined) return null;
                      return (
                        <div key={k} className="text-[10px] flex items-center justify-between px-2 py-1 rounded-lg v-surface-elevated">
                          <span className="v-text-muted">{lbl}</span>
                          <span className="font-semibold v-text-primary tabular-nums">
                            {Math.round(v * 100)}%
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {log.extracted_insights?.evidence_quote && (
          <blockquote className="my-2 border-l-2 border-teal-500 pl-3 text-xs v-text-secondary break-words">
            <span className="block font-semibold mb-1">Customer quote</span>
            “{log.extracted_insights.evidence_quote}”
          </blockquote>
        )}
        {/* Extracted CRM Signals & Action */}
        {log.extracted_insights &&
          (log.extracted_insights.buying_signals?.length > 0 ||
            log.extracted_insights.objections?.length > 0 ||
            log.extracted_insights.recommended_next_action) && (
            <div className="v-surface-muted rounded-xl p-3.5 space-y-2">
              <p className="text-[10px] v-text-muted uppercase tracking-wider font-semibold flex items-center gap-1.5">
                <Tag className="w-3 h-3 text-blue-500" />
                Extracted Buying Signals &amp; Next Action
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(log.extracted_insights.buying_signals || []).map((sig) => (
                  <span
                    key={sig}
                    className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-500/12 text-emerald-600 border border-emerald-500/20"
                  >
                    + {sig}
                  </span>
                ))}
                {(log.extracted_insights.objections || []).map((obj) => (
                  <span
                    key={obj}
                    className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-rose-500/12 text-rose-600 border border-rose-500/20"
                  >
                    ! {obj}
                  </span>
                ))}
              </div>
              {log.extracted_insights.recommended_next_action && (
                <p className="text-xs v-text-secondary">
                  <span className="font-semibold v-text-primary">Next Step:</span>{' '}
                  {log.extracted_insights.recommended_next_action}
                </p>
              )}
            </div>
          )}

        {/* LangGraph Reasoning + Execution Trace */}
        {log.reasoning && (
          <div className="bg-indigo-500/8 rounded-xl p-3.5 sm:p-4 border border-indigo-500/20 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <p className="text-[11px] text-indigo-500 uppercase tracking-wider font-semibold flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                LangGraph Forensic Reasoning
              </p>
              {log.evaluation_source && (
                <span className="text-[10px] font-mono v-surface-elevated px-2 py-0.5 rounded-md v-text-muted">
                  {log.evaluation_source}
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm v-text-primary leading-relaxed font-medium">
              {log.reasoning}
            </p>
            {Array.isArray(log.node_trace) && log.node_trace.length > 0 && (
              <div className="pt-2 border-t border-indigo-500/15 flex flex-wrap items-center gap-1.5">
                <GitBranch className="w-3 h-3 text-indigo-500 shrink-0" />
                {log.node_trace.map((step, i) => (
                  <span
                    key={`${step.node}-${i}`}
                    className="text-[10px] font-mono px-2 py-0.5 rounded-md v-surface-elevated v-text-secondary"
                  >
                    {i + 1}.{step.node}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Summary */}
        {log.summary && (
          <div className="v-surface-muted rounded-xl p-3.5 sm:p-4">
            <p className="text-[10px] v-text-muted uppercase tracking-wider font-semibold mb-1">
              Executive Call Summary
            </p>
            <p className="text-xs sm:text-sm v-text-secondary leading-relaxed">
              {log.summary}
            </p>
          </div>
        )}

        {/* Dialogue Transcript */}
        {log.transcript && (
          <div className="v-surface-muted rounded-xl p-3.5 sm:p-4">
            <div className="flex items-center justify-between mb-3">
              <p className="text-[10px] v-text-muted uppercase tracking-wider font-semibold">
                Conversation Transcript
              </p>
              <button
                onClick={() => handleCopyTranscript(log.transcript, logKey)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold v-input hover:text-blue-500 transition-colors"
              >
                {copiedId === logKey ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-500" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" /> Copy
                  </>
                )}
              </button>
            </div>

            {turns ? (
              <div className="space-y-2.5 max-h-80 overflow-y-auto custom-scrollbar pr-1">
                {turns.map((turn, idx) => (
                  <div
                    key={idx}
                    className={`flex items-start gap-2.5 ${
                      turn.isAi ? '' : 'flex-row-reverse'
                    }`}
                  >
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                        turn.isAi
                          ? 'bg-blue-500/12 text-blue-600 border-blue-500/20'
                          : 'bg-teal-500/12 text-teal-600 border-teal-500/20'
                      }`}
                    >
                      {turn.isAi ? (
                        <Bot className="w-3.5 h-3.5" />
                      ) : (
                        <User className="w-3.5 h-3.5" />
                      )}
                    </div>
                    <div
                      className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed border ${
                        turn.isAi
                          ? 'v-surface-elevated v-text-primary rounded-tl-xs'
                          : 'bg-blue-600 text-white border-blue-500 rounded-tr-xs'
                      }`}
                    >
                      <span
                        className={`text-[10px] font-semibold block mb-0.5 ${
                          turn.isAi ? 'v-text-muted' : 'text-blue-100'
                        }`}
                      >
                        {turn.speaker}
                      </span>
                      {turn.text}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="max-h-64 overflow-y-auto custom-scrollbar p-3 v-code-box rounded-lg">
                <p className="text-xs v-text-secondary whitespace-pre-wrap font-mono leading-relaxed">
                  {log.transcript}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="v-desktop-pane space-y-2.5 flex-1 flex flex-col animate-fade-in">
      {/* Header */}
      <div className="v-surface rounded-xl px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5 relative z-20 shrink-0">
        <div className="absolute top-0 left-0 w-1 h-full rounded-l-xl bg-gradient-to-b from-orange-500 to-amber-400" />

        <div className="pl-2.5">
          <h2 className="font-display text-base sm:text-lg font-semibold v-text-primary tracking-tight leading-tight flex items-center gap-2">
            <ScrollText className="w-4 h-4 text-orange-500" />
            Forensic Call Transcripts
          </h2>
          <p className="text-xs v-text-muted mt-0.5">
            Inspect AI dialogue turns, audio recordings, confidence scores, and LangGraph evaluations.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full md:w-auto">
          <SelectMenu
            value={selectedCompanyId}
            onChange={(val) => onSelectCompany?.(val)}
            options={companies.map((c) => ({ value: c._id, label: c.name }))}
            placeholder="Select Tenant Space"
            emptyMessage="No workspaces yet — open menu → + New"
            icon={Building2}
            className="flex-1 md:w-56 lg:hidden"
            ariaLabel="Select workspace"
          />

          <button
            onClick={() => fetchCallLogs(selectedCompanyId)}
            className="p-2 v-surface-muted v-text-secondary hover:text-orange-500 rounded-lg transition-all active:scale-95 shrink-0 flex items-center justify-center"
            title="Refresh Call Logs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-orange-500' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-rose-500/10 border border-rose-500/25 text-rose-500 p-3 rounded-xl flex items-center gap-2.5 shrink-0">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <p className="text-xs sm:text-sm font-medium">{error}</p>
        </div>
      )}

      {/* Main Container */}
      <div className="v-surface rounded-2xl flex-1 min-h-[300px] flex flex-col relative">
        {/* Filter Bar */}
        <div className="border-b v-border rounded-t-2xl p-3 sm:p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2.5 v-surface-muted shrink-0 relative z-10">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 v-text-muted pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search caller, phone, transcript..."
              className="w-full pl-9 pr-3 h-9 rounded-xl v-input text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Sentiment Chips */}
            <div className="flex flex-wrap items-center gap-1 p-1 min-h-9 v-input rounded-xl">
              {['ALL', 'POSITIVE', 'NEUTRAL', 'NEGATIVE'].map((s) => (
                <button
                  key={s}
                  onClick={() => setSentimentFilter(s)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    sentimentFilter === s
                      ? 'bg-orange-500 text-white'
                      : 'v-text-muted v-row-hover'
                  }`}
                >
                  {s === 'ALL'
                    ? 'All Tones'
                    : s.charAt(0) + s.slice(1).toLowerCase()}
                </button>
              ))}
            </div>

            <SelectMenu
              value={outcomeFilter}
              onChange={(val) => setOutcomeFilter(val)}
              options={[
                { value: 'ALL', label: 'All Outcomes' },
                { value: 'QUALIFIED', label: 'Qualified' },
                { value: 'NEEDS_REVIEW', label: 'Needs Review' },
                { value: 'NOT_INTERESTED', label: 'Not Interested' },
                { value: 'PENDING_EVALUATION', label: 'Pending Evaluation' },
                { value: 'FAILED', label: 'Failed' },
              ]}
              align="right"
              className="flex-1 sm:flex-none sm:min-w-[148px]"
              ariaLabel="Filter by call outcome"
            />
          </div>
        </div>

        {/* Empty / Loading States or Split Master-Detail */}
        {loading && callLogs.length === 0 ? (
          <div className="p-10 flex flex-col items-center justify-center flex-1">
            <Loader2 className="w-8 h-8 text-orange-500 animate-spin mb-3" />
            <p className="text-xs sm:text-sm font-semibold v-text-muted">
              Loading call transcripts...
            </p>
          </div>
        ) : callLogs.length === 0 ? (
          <div className="p-10 sm:p-14 text-center flex-1 flex flex-col items-center justify-center">
            <div className="w-14 h-14 rounded-2xl bg-orange-500/12 flex items-center justify-center text-orange-500 mx-auto mb-3">
              <MessageSquareText className="w-7 h-7" />
            </div>
            <h3 className="font-display text-sm sm:text-base font-semibold v-text-primary mb-1">
              No Call Logs Yet
            </h3>
            <p className="text-xs sm:text-sm v-text-muted max-w-sm mx-auto leading-relaxed">
              When an outbound phone call completes, full transcripts and LangGraph reasoning appear here automatically.
            </p>
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="p-10 text-center flex-1 flex flex-col items-center justify-center">
            <div className="w-12 h-12 rounded-2xl v-surface-muted flex items-center justify-center v-text-muted mx-auto mb-3">
              <Search className="w-6 h-6" />
            </div>
            <h4 className="text-sm font-semibold v-text-primary">No matching call logs</h4>
            <p className="text-xs v-text-muted mt-1">
              Try clearing your search query or adjusting the filters.
            </p>
          </div>
        ) : (
          <div className="flex-1 min-h-[320px] flex v-desktop-pane">
            {/* Desktop Split Master List + Mobile Accordions */}
            <div className="w-full lg:w-[340px] xl:w-[390px] lg:border-r v-border lg:overflow-y-auto custom-scrollbar divide-y v-border shrink-0">
              {filteredLogs.map((log, index) => {
                const key = getLogKey(log, index);
                const isSelectedDesktop =
                  selectedLog && getLogKey(selectedLog, filteredLogs.indexOf(selectedLog)) === key;
                const isExpandedMobile = expandedMobileKey === key;

                return (
                  <div key={key} className="transition-colors">
                    <button
                      onClick={() => {
                        setSelectedKey(key);
                        setExpandedMobileKey(isExpandedMobile ? null : key);
                      }}
                      className={`w-full p-3.5 sm:p-4 flex items-center justify-between text-left transition-all ${
                        isSelectedDesktop
                          ? 'lg:bg-orange-500/10 lg:border-l-2 lg:border-l-orange-500'
                          : 'v-row-hover'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-orange-500/15 via-amber-500/15 to-rose-500/15 border v-border flex items-center justify-center text-orange-600 font-semibold text-xs uppercase shrink-0">
                          {log.customer_name ? (
                            log.customer_name.charAt(0)
                          ) : (
                            <User className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs sm:text-sm font-semibold v-text-primary truncate">
                            {log.customer_name || 'Prospect Call'}
                          </p>
                          <p className="text-[11px] v-text-muted flex items-center gap-1 mt-0.5 font-mono truncate">
                            <Phone className="w-3 h-3 shrink-0" />
                            {log.phone_number || 'Direct Lead'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 ml-2">
                        <div className="flex flex-col items-end gap-1">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border ${getOutcomeBadge(
                              log.outcome
                            )}`}
                          >
                            {log.outcome || 'PENDING'}
                          </span>
                          {log.confidence_score != null && (
                            <span className="text-[10px] font-medium v-text-muted tabular-nums">
                              {(log.confidence_score * 100).toFixed(0)}% score
                            </span>
                          )}
                        </div>
                        <div className="lg:hidden v-text-muted">
                          {isExpandedMobile ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </div>
                      </div>
                    </button>

                    {/* Mobile Inline Drawer (< lg) */}
                    {isExpandedMobile && (
                      <div className="lg:hidden px-3.5 pb-4 pt-1 animate-fade-in">
                        <div className="v-surface-muted rounded-2xl p-3.5">
                          {renderCallDetail(log, key)}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Forensic Inspector Pane (>= lg) */}
            <div className="hidden lg:block flex-1 min-w-0 overflow-y-auto custom-scrollbar p-6">
              {selectedLog &&
                renderCallDetail(
                  selectedLog,
                  getLogKey(selectedLog, filteredLogs.indexOf(selectedLog))
                )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default CallLogs;
