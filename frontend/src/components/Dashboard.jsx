import CampaignReview, { PermissionPanel } from './CampaignReview';
import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  RefreshCw,
  PhoneForwarded,
  Users,
  Building2,
  AlertCircle,
  Phone,
  CheckCircle2,
  XCircle,
  Clock,
  Search,
  Filter,
  UserCheck,
  UserX,
  AlertTriangle,
  Download,
  Plus,
  Loader2,
  Mic,
  MicOff,
  Sparkles,
  Trash2,
  RotateCcw,
  ThumbsUp,
  ThumbsDown,
  ChevronRight,
  Mail,
  Upload,
  Volume2,
  VolumeX,
  ArrowUpRight,
  Activity,
  X,
} from 'lucide-react';
import {
  getCustomers,
  triggerCampaign,
  triggerWorkspaceCampaign,
  callSingleCustomer,
  getAnalytics,
  exportLeadsCsv,
  addCustomer,
  bulkAddCustomers,
  updateCustomerStatus,
  deleteCustomer,
} from '../api';
import SelectMenu from './SelectMenu';



const StatusBadge = ({ status }) => {
  const statusConfig = {
    PENDING: {
      color: 'bg-slate-500/10 v-text-secondary border-slate-500/20',
      icon: Clock,
      label: 'Pending',
    },
    CALL_INITIATED: {
      color: 'bg-blue-500/15 text-blue-600 border-blue-500/30 animate-pulse',
      icon: Phone,
      label: 'Calling...',
    },
    QUALIFIED: {
      color: 'bg-emerald-500/12 text-emerald-600 border-emerald-500/25',
      icon: CheckCircle2,
      label: 'Qualified',
    },
    NOT_INTERESTED: {
      color: 'bg-rose-500/12 text-rose-600 border-rose-500/25',
      icon: XCircle,
      label: 'Not Interested',
    },
    FAILED: {
      color: 'bg-orange-500/12 text-orange-600 border-orange-500/25',
      icon: AlertCircle,
      label: 'Failed',
    },
    NEEDS_REVIEW: {
      color: 'bg-amber-500/12 text-amber-600 border-amber-500/30',
      icon: AlertTriangle,
      label: 'Needs Review',
    },
  };

  const config = statusConfig[status] || statusConfig.PENDING;
  const Icon = config.icon;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${config.color} whitespace-nowrap`}
    >
      <Icon className="w-3 h-3 shrink-0" />
      {config.label}
    </span>
  );
};

const AnimatedCounter = ({
  value,
  label,
  icon: Icon,
  color,
  bgColor,
  isActive,
  onClick,
}) => {
  const [displayValue, setDisplayValue] = useState(0);

  useEffect(() => {
    const target = typeof value === 'number' ? value : parseInt(value, 10) || 0;
    if (target === 0) {
      const id = requestAnimationFrame(() => setDisplayValue(0));
      return () => cancelAnimationFrame(id);
    }

    const duration = 420;
    const startTime = performance.now();
    let rafId;

    const tick = (now) => {
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - (1 - progress) ** 3;
      setDisplayValue(Math.round(target * eased));
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  return (
    <button
      onClick={onClick}
      className={`v-surface rounded-xl px-3 py-2 sm:py-2.5 h-full flex items-center gap-2.5 group transition-all text-left w-full relative overflow-hidden ${
        isActive
          ? 'ring-2 ring-blue-500/45 border-blue-500/40'
          : 'hover:border-blue-400/40 hover:-translate-y-0.5'
      }`}
    >
      <div
        className={`w-8 h-8 rounded-lg ${bgColor} flex items-center justify-center ${color} shrink-0 group-hover:scale-105 transition-transform`}
      >
        <Icon className="w-4 h-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-display text-base sm:text-lg font-semibold v-text-primary tracking-tight leading-none tabular-nums">
          {displayValue}
        </p>
        <p className="text-[11px] v-text-muted font-medium leading-tight mt-0.5">
          {label}
        </p>
      </div>
    </button>
  );
};

const parseBulkLines = (rawText) => {
  if (!rawText.trim()) return [];
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsed = [];
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(',').map((p) => p.trim().replace(/^"|"$/g, ''));
    if (parts.length < 2) continue;
    // Skip CSV header row if present
    if (
      i === 0 &&
      parts[0].toLowerCase().includes('name') &&
      parts[1].toLowerCase().includes('phone')
    ) {
      continue;
    }
    const [name, rawPhone, email] = parts;
    const phone_number = rawPhone.replace(/^'(?=\+)/, '');
    if (name && phone_number) {
      parsed.push({ name, phone_number, email: email || '' });
    }
  }
  return parsed;
};

const formatDuration = (seconds) => {
  const m = String(Math.floor(seconds / 60)).padStart(2, '0');
  const s = String(seconds % 60).padStart(2, '0');
  return `${m}:${s}`;
};

const Dashboard = ({
  companies = [],
  selectedCampaigns = false,
  selectedCompanyId = '',
  onSelectCompany,
  globalSearch = '',
  lastWsEvent = null,
  onInspectTranscript,
}) => {
  const [customers, setCustomers] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(false);
  const [audience, setAudience] = useState(null);
  const [leadError, setLeadError] = useState('');
  const [triggering, setTriggering] = useState(false);
  const [error, setError] = useState('');
  const [campaignNotice, setCampaignNotice] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedLead, setSelectedLead] = useState(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState('');

  // Add Lead Modal State (Single + Bulk CSV tabs)
  const [showAddLeadModal, setShowAddLeadModal] = useState(false);
  const [addModalMode, setAddModalMode] = useState('single'); // 'single' | 'bulk'
  const [newLeadName, setNewLeadName] = useState('');
  const [newLeadPhone, setNewLeadPhone] = useState('');
  const [newLeadEmail, setNewLeadEmail] = useState('');
  const [bulkText, setBulkText] = useState('');
  const [addingLead, setAddingLead] = useState(false);
  const [addLeadError, setAddLeadError] = useState('');

  // WebRTC Call State
  const [webCallState, setWebCallState] = useState('inactive'); // 'inactive' | 'connecting' | 'active'
  const [activeWebCustomer, setActiveWebCustomer] = useState(null);
  const [callSeconds, setCallSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);

  const vapiRef = useRef(null);
  const selectedCompanyIdRef = useRef(selectedCompanyId);
  useEffect(() => {
    selectedCompanyIdRef.current = selectedCompanyId;
  }, [selectedCompanyId]);

  const fetchCustomers = useCallback(async (companyId) => {
    if (!companyId) return;
    setLoading(true);
    setError('');
    try {
      const data = await getCustomers(companyId);
      const list = data.customers || [];
      setCustomers(list);
      setSelectedLead((prev) =>
        prev ? list.find((item) => item._id === prev._id) || prev : null
      );
    } catch {
      setError('Failed to load leads for this tenant.');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchAnalytics = useCallback(async (companyId) => {
    if (!companyId) return;
    try {
      const data = await getAnalytics(companyId);
      setAnalytics(data);
    } catch {
      // Non-critical
    }
  }, []);

  useEffect(() => {
    if (!selectedCompanyId) return undefined;
    const id = requestAnimationFrame(() => {
      setStatusFilter('ALL');
      fetchCustomers(selectedCompanyId);
      fetchAnalytics(selectedCompanyId);
    });
    return () => cancelAnimationFrame(id);
  }, [selectedCompanyId, fetchCustomers, fetchAnalytics]);

  // React to shared WebSocket events from App.jsx
  useEffect(() => {
    if (!lastWsEvent || !selectedCompanyId) return undefined;
    if (!lastWsEvent.company_id || lastWsEvent.company_id === selectedCompanyId) {
      const id = requestAnimationFrame(() => {
        fetchCustomers(selectedCompanyId);
        fetchAnalytics(selectedCompanyId);
      });
      return () => cancelAnimationFrame(id);
    }
    return undefined;
  }, [lastWsEvent, selectedCompanyId, fetchCustomers, fetchAnalytics]);

  // WebRTC stopwatch timer
  useEffect(() => {
    if (webCallState !== 'active') return undefined;
    const timer = setInterval(() => {
      setCallSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [webCallState]);

  // Vapi Web SDK listeners
  useEffect(() => {
    if (!import.meta.env.VITE_VAPI_PUBLIC_KEY) return undefined;
    let disposed = false;

    const onCallStart = () => {
      setCallSeconds(0);
      setWebCallState('active');
      setIsMuted(false);
    };
    const onCallEnd = () => {
      setWebCallState('inactive');
      setActiveWebCustomer(null);
      setCallSeconds(0);
      setIsMuted(false);
      const cid = selectedCompanyIdRef.current;
      if (cid) {
        setTimeout(() => {
          fetchCustomers(cid);
          fetchAnalytics(cid);
        }, 2500);
      }
    };
    const onError = (e) => {
      setWebCallState('inactive');
      setActiveWebCustomer(null);
      setCallSeconds(0);
      setIsMuted(false);
      setError('Web call failed: ' + (e?.message || 'Connection error'));
    };

    import('@vapi-ai/web').then(({ default: module }) => {
      if (disposed) return;
      const Vapi = module.default || module;
      const instance = new Vapi(import.meta.env.VITE_VAPI_PUBLIC_KEY);
      vapiRef.current = instance;
      instance.on('call-start', onCallStart);
      instance.on('call-end', onCallEnd);
      instance.on('error', onError);
    }).catch(() => {
      if (!disposed) setError('Browser audio could not load. Refresh to retry.');
    });

    return () => {
      disposed = true;
      const instance = vapiRef.current;
      vapiRef.current = null;
      if (!instance) return;
      instance.off('call-start', onCallStart);
      instance.off('call-end', onCallEnd);
      instance.off('error', onError);
      try {
        instance.stop?.();
      } catch {
        // Ignore cleanup stop errors when call was already inactive
      }
    };
  }, [fetchCustomers, fetchAnalytics]);

  const handleWebCall = async (customer) => {
    if (!import.meta.env.VITE_VAPI_PUBLIC_KEY) {
      setError(
        'Please add VITE_VAPI_PUBLIC_KEY to your frontend environment to enable in-browser WebRTC calls.'
      );
      return;
    }
    if (!vapiRef.current) {
      setError('Browser audio is still loading. Try again shortly.');
      return;
    }

    if (webCallState !== 'inactive') return;
    setCallSeconds(0);
    setWebCallState('connecting');
    setActiveWebCustomer(customer);
    setError('');

    const company = companies.find((c) => c._id === selectedCompanyId);
    const systemPrompt = `You are an AI assistant calling on behalf of ${
      company?.name || 'our company'
    }.\nYou are speaking with a test operator.\n${
      company?.instructions || ''
    }\nYour goal is to qualify the lead and collect information. Keep the conversation concise and natural.`;

    const assistant = {
      model: {
        provider: 'openai',
        model: 'gpt-3.5-turbo',
        messages: [{ role: 'system', content: systemPrompt }],
      },
      voice: {
        provider: '11labs',
        voiceId: 'bIHbv24MWmeRgasZH58o',
      },
      // Browser rehearsals never submit production lead IDs or webhook credentials.
      firstMessage: `Hello, I’m an AI assistant calling from ${company?.name || 'our team'}. How are you today?`,
    };

    try {
      await vapiRef.current.start(assistant);
    } catch (e) {
      setWebCallState('inactive');
      setActiveWebCustomer(null);
      setError('Failed to start web call: ' + (e?.message || 'Unknown error'));
    }
  };

  const endWebCall = () => {
    if (vapiRef.current) {
      vapiRef.current.stop();
    }
  };

  const toggleMute = () => {
    const instance = vapiRef.current;
    if (!instance || typeof instance.setMuted !== 'function') {
      return;
    }
    const nextMuted = !isMuted;
    instance.setMuted(nextMuted);
    setIsMuted(nextMuted);
  };

  const handleTriggerCampaign = async (contactIds) => {
    setAudience(null);
    if (!selectedCompanyId || triggering) return;
    if (selectedCampaigns && !contactIds?.length) return;
    if (!selectedCampaigns && (contactIds || activeSearch || !['ALL', 'PENDING'].includes(statusFilter))) return;
    setTriggering(true);
    setError('');
    setCampaignNotice('');
    try {
      const res = selectedCampaigns
        ? await triggerCampaign(selectedCompanyId, contactIds)
        : await triggerWorkspaceCampaign(selectedCompanyId);
      const count = res?.triggered_count;
      setCampaignNotice(
        count
          ? `Outbound calls queued for ${count} pending ${count === 1 ? 'lead' : 'leads'}.`
          : res?.message || 'Campaign request dispatched.'
      );
      setTimeout(() => setCampaignNotice(''), 5000);
      await fetchCustomers(selectedCompanyId);
      await fetchAnalytics(selectedCompanyId);
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to initiate outbound campaign.');
    } finally {
      setTriggering(false);
    }
  };

  const handleAddLead = async (e) => {
    e.preventDefault();
    setAddingLead(true);
    setAddLeadError('');
    try {
      if (addModalMode === 'single') {
        if (!newLeadName.trim() || !newLeadPhone.trim()) {
          setAddLeadError('Name and Phone Number are required.');
          setAddingLead(false);
          return;
        }
        await addCustomer({
          company_id: selectedCompanyId,
          name: newLeadName.trim(),
          phone_number: newLeadPhone.trim(),
          email: newLeadEmail.trim() || null,
        });
        setNewLeadName('');
        setNewLeadPhone('');
        setNewLeadEmail('');
      } else {
        const rows = parseBulkLines(bulkText);
        if (rows.length === 0) {
          setAddLeadError(
            'No valid rows found. Format each line as: Name, +Phone, OptionalEmail'
          );
          setAddingLead(false);
          return;
        }
        try {
          await bulkAddCustomers(selectedCompanyId, rows);
        } catch (bulkErr) {
          if (bulkErr.response?.status === 404 || bulkErr.response?.status === 405) {
            for (const row of rows) {
              await addCustomer({
                company_id: selectedCompanyId,
                name: row.name,
                phone_number: row.phone_number,
                email: row.email || null,
              });
            }
          } else {
            throw bulkErr;
          }
        }
        setBulkText('');
      }
      setShowAddLeadModal(false);
      await fetchCustomers(selectedCompanyId);
      await fetchAnalytics(selectedCompanyId);
    } catch (err) {
      setAddLeadError(
        err.response?.data?.detail || 'Failed to add lead. Verify phone format (+91 / +1...).'
      );
    } finally {
      setAddingLead(false);
    }
  };

  const handleCsvFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      setBulkText(String(ev.target?.result || ''));
    };
    reader.readAsText(file);
  };

  const openLeadModal = (customer) => {
    setSelectedLead(customer);
    setResolutionNote(customer.review_notes || '');
    setStatusFeedback('');
    setLeadError('');
  };

  const handleStatusChange = async (newStatus) => {
    if (!selectedLead) return;
    setUpdatingStatus(true);
    setStatusFeedback('');
    setLeadError('');
    try {
      await updateCustomerStatus(
        selectedLead._id,
        newStatus,
        resolutionNote.trim() ? resolutionNote.trim() : null
      );
      setSelectedLead((prev) => ({
        ...prev,
        status: newStatus,
        review_notes: resolutionNote.trim() || prev.review_notes,
      }));
      await fetchCustomers(selectedCompanyId);
      await fetchAnalytics(selectedCompanyId);
      setStatusFeedback(`Updated status to ${newStatus}`);
      setTimeout(() => setStatusFeedback(''), 2500);
    } catch (err) {
      setLeadError(err.response?.data?.detail || 'Failed to update lead status');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleDialSingleLead = async (lead) => {
    if (!lead?._id || !window.confirm(`Place a real phone call to ${lead.phone_number}? Confirm permission and local calling hours first.`)) return;
    setUpdatingStatus(true);
    setStatusFeedback('');
    setLeadError('');
    try {
      await callSingleCustomer(lead._id);
      setSelectedLead((prev) =>
        prev ? { ...prev, status: 'CALL_INITIATED', last_call_error: null } : prev
      );
      setStatusFeedback('Outbound phone call triggered');
      setTimeout(() => setStatusFeedback(''), 3000);
      await fetchCustomers(selectedCompanyId);
      await fetchAnalytics(selectedCompanyId);
    } catch (err) {
      setLeadError(err.response?.data?.detail || 'Failed to trigger outbound call for lead');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleDeleteLead = async (customerId) => {
    if (
      !window.confirm(
        'Are you sure you want to delete this lead? Associated call logs will also be removed.'
      )
    ) {
      return;
    }
    setUpdatingStatus(true);
    try {
      await deleteCustomer(customerId);
      setSelectedLead(null);
      await fetchCustomers(selectedCompanyId);
      await fetchAnalytics(selectedCompanyId);
    } catch {
      setError('Failed to delete lead');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const selectedCompany = companies.find((c) => c._id === selectedCompanyId);
  const activeSearch = (searchTerm || globalSearch || '').trim().toLowerCase();

  const filteredCustomers = customers
    .filter((c) => {
      const matchesSearch =
        !activeSearch ||
        c.name.toLowerCase().includes(activeSearch) ||
        c.phone_number.includes(activeSearch) ||
        (c.email && c.email.toLowerCase().includes(activeSearch)) ||
        (c.status && c.status.toLowerCase().includes(activeSearch));

      const matchesStatus = statusFilter === 'ALL' || c.status === statusFilter;
      return matchesSearch && matchesStatus;
    })
    .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

  const pendingResults = filteredCustomers.filter(c => c.status === 'PENDING');
  const canReview = !triggering && pendingResults.length > 0;
  const workspaceFiltered = !selectedCampaigns && (activeSearch || !['ALL', 'PENDING'].includes(statusFilter));
  const pendingCount = customers.filter((c) => c.status === 'PENDING').length;
  const callingCount = customers.filter((c) => c.status === 'CALL_INITIATED').length;
  const qualifiedCount = customers.filter((c) => c.status === 'QUALIFIED').length;
  const notInterestedCount = customers.filter((c) => c.status === 'NOT_INTERESTED').length;
  const needsReviewCount = customers.filter((c) => c.status === 'NEEDS_REVIEW').length;
  const failedCount = customers.filter((c) => c.status === 'FAILED').length;

  const totalCount = customers.length;
  const conversionRate =
    analytics?.conversion_rate ??
    (totalCount > 0 ? Math.round((qualifiedCount / totalCount) * 1000) / 10 : 0);
  const avgConfidence = analytics?.avg_confidence ?? 0;
  const parsedBulkRows = parseBulkLines(bulkText);

  const filterTabs = [
    { id: 'ALL', label: 'All Leads', count: totalCount },
    { id: 'PENDING', label: 'Pending', count: pendingCount },
    ...(callingCount > 0
      ? [{ id: 'CALL_INITIATED', label: 'Calling', count: callingCount }]
      : []),
    { id: 'QUALIFIED', label: 'Qualified', count: qualifiedCount },
    { id: 'NEEDS_REVIEW', label: 'Needs Review', count: needsReviewCount },
    { id: 'NOT_INTERESTED', label: 'Not Interested', count: notInterestedCount },
    ...(failedCount > 0 ? [{ id: 'FAILED', label: 'Failed', count: failedCount }] : []),
  ];

  // Radial ring math
  const ringRadius = 16;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset =
    ringCircumference - (Math.min(Math.max(conversionRate, 0), 100) / 100) * ringCircumference;

  return (
    <div className="space-y-2.5 flex-1 flex flex-col lg:min-h-0 lg:overflow-hidden lg:h-full">
      {/* Campaign Top Control Card */}
      <div className="v-surface rounded-xl px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5 relative z-20 shrink-0">
        <div className="absolute top-0 left-0 w-1 h-full rounded-l-xl bg-gradient-to-b from-blue-600 via-cyan-500 to-teal-400" />

        <div className="pl-2.5 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="font-display text-base sm:text-lg font-semibold v-text-primary tracking-tight leading-tight">
              Campaign Command Center
            </h2>
            {callingCount > 0 && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-500/15 text-blue-600 border border-blue-500/25 animate-pulse">
                <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                {callingCount} Live
              </span>
            )}
          </div>
          <p className="text-xs v-text-muted mt-0.5">
            Automate outbound calls and qualify leads in real time.
          </p>
        </div>

        {/* Workspace Picker (visible < lg, synced cleanly with Sidebar) + Refresh */}
        <div className="flex items-center gap-2 w-full md:w-auto">
          <SelectMenu
            value={selectedCompanyId}
            onChange={(val) => onSelectCompany?.(val)}
            options={companies.map((c) => ({ value: c._id, label: c.name }))}
            placeholder="Select Tenant Space"
            icon={Building2}
            className="flex-1 md:w-56 lg:hidden"
            ariaLabel="Select workspace"
          />

          {selectedCompany && (
            <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-lg v-surface-muted text-xs font-medium v-text-secondary">
              <Building2 className="w-3.5 h-3.5 text-blue-500" />
              <span>{selectedCompany.name}</span>
            </div>
          )}

          <button
            onClick={() => {
              fetchCustomers(selectedCompanyId);
              fetchAnalytics(selectedCompanyId);
            }}
            className="p-2 v-surface-muted v-text-secondary hover:text-blue-500 rounded-lg transition-all active:scale-95 shrink-0 flex items-center justify-center"
            title="Refresh Leads & Analytics"
            aria-label="Refresh Data"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-blue-500' : ''}`} />
          </button>
        </div>
      </div>

      {!selectedCompanyId && (
        <section className="v-surface rounded-2xl p-8 text-center space-y-2">
          <Building2 className="mx-auto text-blue-600" />
          <h3 className="font-semibold text-lg">Create your first workspace</h3>
          <p className="text-sm v-text-secondary">Choose New in the workspace menu, then add your agent instructions and contacts.</p>
        </section>
      )}

      {/* Live WebRTC Audio Call HUD */}
      {(webCallState === 'connecting' || webCallState === 'active') && activeWebCustomer && (
        <div className="rounded-2xl bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 text-white p-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3 border border-cyan-500/30 shadow-lg shadow-blue-950/25 shrink-0 animate-fade-in">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-end gap-0.5 h-5 px-2.5 py-1 rounded-xl bg-cyan-500/15 border border-cyan-400/25 shrink-0">
              <span className="w-1 h-2 bg-cyan-400 rounded-full voice-bar" />
              <span
                className="w-1 h-4 bg-teal-300 rounded-full voice-bar"
                style={{ animationDelay: '0.15s' }}
              />
              <span
                className="w-1 h-3 bg-blue-400 rounded-full voice-bar"
                style={{ animationDelay: '0.3s' }}
              />
              <span
                className="w-1 h-4 bg-cyan-300 rounded-full voice-bar"
                style={{ animationDelay: '0.45s' }}
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs sm:text-sm font-semibold truncate">
                  {activeWebCustomer.name}
                </span>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-white/10 text-cyan-200 tabular-nums">
                  {webCallState === 'connecting' ? 'Connecting...' : formatDuration(callSeconds)}
                </span>
              </div>
              <p className="text-[11px] text-slate-300 font-mono truncate">
                Browser rehearsal · No CRM updates
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {webCallState === 'active' && (
              <button
                onClick={toggleMute}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-colors ${
                  isMuted
                    ? 'bg-amber-500/20 text-amber-200 border-amber-400/30'
                    : 'bg-white/10 text-white border-white/15 hover:bg-white/15'
                }`}
              >
                {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                {isMuted ? 'Muted' : 'Mic On'}
              </button>
            )}
            <button
              onClick={endWebCall}
              className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors"
            >
              <MicOff className="w-3.5 h-3.5" />
              End Call
            </button>
          </div>
        </div>
      )}

      {analytics?.total_leads > totalCount && <p className="text-xs v-text-secondary">Search and campaigns cover the latest {totalCount} contacts. Export CSV for the full directory.</p>}
      {/* Feedback & Errors */}
      {error && (
        <div className="bg-rose-500/10 border border-rose-500/25 text-rose-500 p-3 rounded-xl flex items-center justify-between gap-3 animate-fade-in shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <p className="text-xs sm:text-sm font-medium truncate">{error}</p>
          </div>
          <button onClick={() => setError('')} className="p-1 rounded-lg hover:bg-rose-500/10">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {campaignNotice && (
        <div className="bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 p-3 rounded-xl flex items-center justify-between gap-3 animate-fade-in shrink-0">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <p className="text-xs sm:text-sm font-medium">{campaignNotice}</p>
          </div>
          <button
            onClick={() => setCampaignNotice('')}
            className="p-1 rounded-lg hover:bg-emerald-500/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Executive Telemetry Strip: 4 Click-to-Filter KPIs + Conversion Ring */}
      {selectedCompanyId && (
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-12 gap-2.5 sm:gap-3 shrink-0">
          <div className="col-span-1 xl:col-span-2">
            <AnimatedCounter
              value={totalCount}
              label="Total Leads"
              icon={Users}
              color="text-blue-600"
              bgColor="bg-blue-500/12"
              isActive={statusFilter === 'ALL'}
              onClick={() => setStatusFilter('ALL')}
            />
          </div>
          <div className="col-span-1 xl:col-span-2">
            <AnimatedCounter
              value={qualifiedCount}
              label="Qualified"
              icon={UserCheck}
              color="text-emerald-600"
              bgColor="bg-emerald-500/12"
              isActive={statusFilter === 'QUALIFIED'}
              onClick={() =>
                setStatusFilter(statusFilter === 'QUALIFIED' ? 'ALL' : 'QUALIFIED')
              }
            />
          </div>
          <div className="col-span-1 xl:col-span-2">
            <AnimatedCounter
              value={needsReviewCount}
              label="Needs Review"
              icon={AlertTriangle}
              color="text-amber-600"
              bgColor="bg-amber-500/12"
              isActive={statusFilter === 'NEEDS_REVIEW'}
              onClick={() =>
                setStatusFilter(statusFilter === 'NEEDS_REVIEW' ? 'ALL' : 'NEEDS_REVIEW')
              }
            />
          </div>
          <div className="col-span-1 xl:col-span-2">
            <AnimatedCounter
              value={notInterestedCount}
              label="Not Interested"
              icon={UserX}
              color="text-rose-600"
              bgColor="bg-rose-500/12"
              isActive={statusFilter === 'NOT_INTERESTED'}
              onClick={() =>
                setStatusFilter(
                  statusFilter === 'NOT_INTERESTED' ? 'ALL' : 'NOT_INTERESTED'
                )
              }
            />
          </div>

          {/* Conversion Telemetry Card */}
          <div className="col-span-2 sm:col-span-4 h-full v-surface rounded-xl px-3.5 py-2 sm:py-2.5 flex items-center gap-3">
            <div className="relative w-10 h-10 shrink-0 flex items-center justify-center">
              <svg className="w-10 h-10 -rotate-90" viewBox="0 0 40 40">
                <circle
                  cx="20"
                  cy="20"
                  r={ringRadius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4"
                  className="text-slate-500/15"
                />
                <circle
                  cx="20"
                  cy="20"
                  r={ringRadius}
                  fill="none"
                  stroke="url(#convGrad)"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  className="transition-all duration-700"
                />
                <defs>
                  <linearGradient id="convGrad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#10b981" />
                    <stop offset="100%" stopColor="#06b6d4" />
                  </linearGradient>
                </defs>
              </svg>
              <span className="absolute text-[10px] font-semibold v-text-primary tabular-nums">
                {Math.round(conversionRate)}%
              </span>
            </div>

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold v-text-primary leading-tight">
                  Qualified share
                </span>
                {avgConfidence > 0 && (
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-indigo-500/12 text-indigo-500 tabular-nums">
                    Avg score {avgConfidence}%
                  </span>
                )}
              </div>
              {/* Segmented distribution bar */}
              <div className="w-full h-1.5 rounded-full bg-slate-500/15 overflow-hidden flex">
                {totalCount > 0 && (
                  <>
                    <div
                      style={{ width: `${(qualifiedCount / totalCount) * 100}%` }}
                      className="bg-emerald-500 transition-all duration-500"
                      title={`Qualified: ${qualifiedCount}`}
                    />
                    <div
                      style={{ width: `${(needsReviewCount / totalCount) * 100}%` }}
                      className="bg-amber-500 transition-all duration-500"
                      title={`Needs Review: ${needsReviewCount}`}
                    />
                    <div
                      style={{
                        width: `${((pendingCount + callingCount) / totalCount) * 100}%`,
                      }}
                      className="bg-blue-500/70 transition-all duration-500"
                      title={`Pending/Active: ${pendingCount + callingCount}`}
                    />
                    <div
                      style={{
                        width: `${((notInterestedCount + failedCount) / totalCount) * 100}%`,
                      }}
                      className="bg-rose-500 transition-all duration-500"
                      title={`Closed/Failed: ${notInterestedCount + failedCount}`}
                    />
                  </>
                )}
              </div>
              <p className="text-[11px] v-text-muted truncate tabular-nums">
                {pendingCount} pending · {analytics?.total_calls ?? 0} total calls logged
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Main Directory Workbench */}
      {selectedCompanyId && (
        <div className="v-surface rounded-2xl overflow-hidden flex flex-col flex-1 min-h-0">
          {/* Toolbar */}
          <div className="border-b v-border p-3 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3 v-surface-muted shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-blue-500/12 border border-blue-500/20 flex items-center justify-center text-blue-600 shrink-0">
                <Users className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-display text-sm sm:text-base font-semibold v-text-primary tracking-tight">
                  Lead Directory
                </h3>
                <p className="text-[11px] v-text-muted tabular-nums">
                  Showing {filteredCustomers.length} of {analytics?.total_leads ?? totalCount} prospects
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-2.5">
              <div className="relative w-full sm:w-52 xl:w-60">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 v-text-muted pointer-events-none" />
                <input
                  type="text"
                  placeholder="Filter leads..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9 pr-3 h-9 sm:h-10 w-full v-input rounded-xl text-xs sm:text-sm focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <button
                  onClick={() => {
                    setAddLeadError('');
                    setAddModalMode('single');
                    setShowAddLeadModal(true);
                  }}
                  className="flex-1 sm:flex-none whitespace-nowrap flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 h-9 sm:h-10 rounded-xl font-semibold text-xs sm:text-sm bg-blue-500/12 text-blue-600 border border-blue-500/25 hover:bg-blue-500/20 transition-all active:scale-95"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span className="sm:hidden">Lead</span>
                  <span className="hidden sm:inline">Add Lead</span>
                </button>

                <button
                  onClick={async () => {
                    try {
                      const blob = await exportLeadsCsv(selectedCompanyId);
                      const url = window.URL.createObjectURL(new Blob([blob]));
                      const link = document.createElement('a');
                      link.href = url;
                      link.setAttribute(
                        'download',
                        `${selectedCompany?.name || 'leads'}_export.csv`
                      );
                      document.body.appendChild(link);
                      link.click();
                      link.remove();
                        window.URL.revokeObjectURL(url);
                    } catch (e) {
                      console.error('Export failed', e);
                    }
                  }}
                  className="flex-1 sm:flex-none whitespace-nowrap flex items-center justify-center gap-1.5 px-2.5 sm:px-3 h-9 sm:h-10 rounded-xl font-semibold text-xs sm:text-sm v-input v-text-secondary hover:text-emerald-600 hover:border-emerald-500/40 transition-all active:scale-95"
                  title="Export leads to CSV"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  CSV
                </button>

                <button
                  onClick={() => setAudience(pendingResults)}
                  title={workspaceFiltered ? 'Clear filters to review a workspace-wide campaign' : 'Review outbound calls'}
                  disabled={!canReview || workspaceFiltered}
                  className={`flex-1 min-w-fit sm:flex-none whitespace-nowrap relative overflow-hidden flex items-center justify-center gap-1.5 px-2.5 sm:px-4 h-9 sm:h-10 rounded-xl font-semibold text-xs sm:text-sm transition-all group ${
                    !canReview || workspaceFiltered
                      ? 'v-surface-muted v-text-muted opacity-60 cursor-not-allowed'
                      : 'bg-gradient-to-r from-blue-600 via-cyan-600 to-teal-500 text-white hover:shadow-md hover:shadow-blue-500/20 active:scale-95'
                  }`}
                >
                  {!triggering && pendingResults.length > 0 && (
                    <div className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/25 to-transparent group-hover:animate-[shimmer_1.5s_infinite]" />
                  )}
                  {triggering ? (
                    <RefreshCw className="w-4 h-4 shrink-0 animate-spin" />
                  ) : (
                    <PhoneForwarded className="w-4 h-4 shrink-0" />
                  )}
                  <span>{triggering ? 'Queueing…' : 'Review calls'}</span>
                </button>
              </div>
            </div>
          </div>

          {workspaceFiltered && (
            <p className="px-4 pt-2 text-xs v-text-secondary">
              Campaigns apply to the whole workspace. Clear filters to review all pending leads.
            </p>
          )}
          {/* Filter Pills */}
          <div className="px-3 sm:px-5 py-2 border-b v-border flex flex-wrap items-center gap-1.5 shrink-0">
            {filterTabs.map((tab) => {
              const isActive = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all flex items-center gap-1.5 ${
                    isActive
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'v-text-secondary v-row-hover'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full font-semibold tabular-nums ${
                      isActive ? 'bg-white/25 text-white' : 'bg-slate-500/15 v-text-muted'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Table / Mobile Feed */}
          <div className="overflow-x-auto lg:overflow-y-auto lg:flex-1 lg:min-h-0 custom-scrollbar">
            {loading && customers.length === 0 ? (
              <div className="p-10 flex flex-col items-center justify-center">
                <Loader2 className="w-8 h-8 text-blue-500 animate-spin mb-3" />
                <p className="text-xs sm:text-sm font-semibold v-text-muted">
                  Loading leads data...
                </p>
              </div>
            ) : filteredCustomers.length === 0 ? (
              <div className="p-10 sm:p-14 text-center">
                <div className="w-12 h-12 rounded-2xl v-surface-muted flex items-center justify-center v-text-muted mx-auto mb-3">
                  <Filter className="w-6 h-6" />
                </div>
                <h4 className="text-sm font-semibold v-text-primary">
                  No matching leads found
                </h4>
                <p className="text-xs v-text-muted mt-1 max-w-sm mx-auto">
                  {activeSearch || statusFilter !== 'ALL'
                    ? 'Try clearing your search query or selecting All Leads.'
                    : "Use '+ Add Lead' to create a single contact or batch import via CSV."}
                </p>
                {(activeSearch || statusFilter !== 'ALL') && (
                  <button
                    onClick={() => {
                      setSearchTerm('');
                      setStatusFilter('ALL');
                    }}
                    className="mt-3 text-xs font-semibold text-blue-500 hover:underline"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <table className="hidden xl:table min-w-full divide-y v-border">
                  <thead className="v-surface-muted sticky top-0 z-10 backdrop-blur-md">
                    <tr>
                      <th
                        scope="col"
                        className="px-4 py-3 text-left text-[11px] font-semibold v-text-muted uppercase tracking-wider"
                      >
                        Prospect
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-3 text-left text-[11px] font-semibold v-text-muted uppercase tracking-wider"
                      >
                        Phone
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-3 text-left text-[11px] font-semibold v-text-muted uppercase tracking-wider"
                      >
                        AI Telemetry
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-3 text-left text-[11px] font-semibold v-text-muted uppercase tracking-wider"
                      >
                        Status
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-3 text-right text-[11px] font-semibold v-text-muted uppercase tracking-wider"
                      >
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y v-border">
                    {filteredCustomers.map((customer) => {
                      const isThisWebCall =
                        (webCallState === 'active' || webCallState === 'connecting') &&
                        activeWebCustomer?._id === customer._id;
                      const hasScore = customer.confidence_score != null;

                      return (
                        <tr
                          key={customer._id}
                          onClick={() => openLeadModal(customer)}
                          className="v-row-hover transition-colors group cursor-pointer"
                        >
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="flex items-center gap-3">
                              <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-blue-500/15 to-teal-500/20 border v-border flex items-center justify-center text-blue-600 font-semibold text-xs uppercase shrink-0">
                                {customer.name.charAt(0)}
                              </div>
                              <div className="min-w-0">
                                <span className="text-xs sm:text-sm font-semibold v-text-primary group-hover:text-blue-500 transition-colors block truncate">
                                  {customer.name}
                                </span>
                                {customer.email && (
                                  <span className="text-[11px] v-text-muted block truncate">
                                    {customer.email}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="flex items-center gap-1.5 text-xs v-text-secondary font-medium font-mono">
                              <Phone className="w-3.5 h-3.5 v-text-muted shrink-0" />
                              {customer.phone_number}
                            </div>
                          </td>

                          <td className="px-4 py-3 whitespace-nowrap">
                            {hasScore || customer.sentiment ? (
                              <div className="flex items-center gap-2">
                                {hasScore && (
                                  <span
                                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-md tabular-nums ${
                                      customer.confidence_score >= 0.8
                                        ? 'bg-emerald-500/12 text-emerald-600'
                                        : customer.confidence_score >= 0.6
                                        ? 'bg-amber-500/12 text-amber-600'
                                        : 'bg-rose-500/12 text-rose-600'
                                    }`}
                                  >
                                    {(customer.confidence_score * 100).toFixed(0)}% score
                                  </span>
                                )}
                                {customer.sentiment && (
                                  <span className="text-[11px] v-text-muted font-medium">
                                    {customer.do_not_call ? 'Do not call' : customer.sentiment === 'POSITIVE'
                                      ? 'Positive'
                                      : customer.sentiment === 'NEGATIVE'
                                      ? 'Negative'
                                      : 'Neutral'}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-[11px] v-text-muted inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md v-surface-muted">
                                <Activity className="w-3 h-3 opacity-60" />
                                {customer.do_not_call ? 'Do not call' : customer.status === 'FAILED' ? 'Call failed' : 'No score'}
                              </span>
                            )}
                          </td>

                          <td className="px-4 py-3 whitespace-nowrap">
                            <StatusBadge status={customer.status} />
                          </td>

                          <td className="px-4 py-3 whitespace-nowrap text-right text-xs font-semibold">
                            <div
                              className="flex justify-end items-center gap-2"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {(customer.status === 'PENDING' || isThisWebCall) && (
                                <button
                                  onClick={() =>
                                    isThisWebCall ? endWebCall() : handleWebCall(customer)
                                  }
                                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all border ${
                                    isThisWebCall
                                      ? 'bg-rose-500/15 text-rose-600 border-rose-500/30 hover:bg-rose-500/25'
                                      : 'bg-indigo-500/12 text-indigo-600 border-indigo-500/25 hover:bg-indigo-500/20'
                                  }`}
                                >
                                  {isThisWebCall ? (
                                    <>
                                      <MicOff className="w-3.5 h-3.5" /> End
                                    </>
                                  ) : (
                                    <>
                                      <Mic className="w-3.5 h-3.5" /> Web test
                                    </>
                                  )}
                                </button>
                              )}
                              <button
                                onClick={() => openLeadModal(customer)}
                                className="text-blue-600 hover:bg-blue-500/10 px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1"
                              >
                                <span>Inspect</span>
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {/* Mobile Cards */}
                <div className="xl:hidden p-2.5 space-y-2.5">
                  {filteredCustomers.map((customer) => {
                    const isThisWebCall =
                      (webCallState === 'active' || webCallState === 'connecting') &&
                      activeWebCustomer?._id === customer._id;

                    return (
                      <div
                        key={customer._id}
                        onClick={() => openLeadModal(customer)}
                        className="p-3.5 rounded-xl v-surface-muted flex flex-col gap-2.5 transition-colors cursor-pointer"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-500/15 to-teal-500/20 border v-border flex items-center justify-center text-blue-600 font-semibold text-xs uppercase shrink-0">
                              {customer.name.charAt(0)}
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-sm v-text-primary leading-tight truncate">
                                {customer.name}
                              </p>
                              <p className="text-xs v-text-muted font-mono mt-0.5 truncate">
                                {customer.phone_number}
                              </p>
                            </div>
                          </div>
                          <StatusBadge status={customer.status} />
                        </div>

                        {customer.email && (
                          <p className="text-[11px] v-text-muted truncate flex items-center gap-1">
                            <Mail className="w-3 h-3" /> {customer.email}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between pt-2 border-t v-border text-[11px] v-text-muted">
                          <span className="flex items-center gap-1.5">
                            {customer.confidence_score != null ? (
                              <span className="font-semibold text-indigo-500 tabular-nums">
                                {(customer.confidence_score * 100).toFixed(0)}% score ·{' '}
                                {customer.sentiment || 'NEUTRAL'}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md v-surface-muted">
                                <Activity className="w-3 h-3 opacity-60" />
                                {customer.do_not_call ? 'Do not call' : customer.status === 'FAILED' ? 'Call failed' : 'No score'}
                              </span>
                            )}
                          </span>

                          <div
                            className="flex items-center gap-2"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {(customer.status === 'PENDING' || isThisWebCall) && (
                              <button
                                onClick={() =>
                                  isThisWebCall ? endWebCall() : handleWebCall(customer)
                                }
                                className={`px-2.5 py-1 rounded-lg font-semibold text-xs flex items-center gap-1 border ${
                                  isThisWebCall
                                    ? 'bg-rose-500/15 text-rose-600 border-rose-500/30'
                                    : 'bg-indigo-500/12 text-indigo-600 border-indigo-500/25'
                                }`}
                              >
                                {isThisWebCall ? (
                                  <>
                                    <MicOff className="w-3 h-3" /> End
                                  </>
                                ) : (
                                  <>
                                    <Mic className="w-3 h-3" /> Web test
                                  </>
                                )}
                              </button>
                            )}
                            <button onClick={() => openLeadModal(customer)} className="text-blue-600 font-semibold flex items-center gap-0.5">
                              Inspect <ChevronRight className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {audience && <CampaignReview pending={audience} company={selectedCompany?.name}
        selectedCampaigns={selectedCampaigns}
        onCancel={() => setAudience(null)} onLaunch={handleTriggerCampaign} />}

      {/* Lead Inspector Modal */}
      {selectedLead &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-xs animate-fade-in"
            onClick={() => setSelectedLead(null)}
          >
            <div
              className="v-surface-elevated rounded-2xl w-full max-w-lg p-5 sm:p-6 relative overflow-hidden max-h-[92dvh] flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                aria-label="Close lead details"
                onClick={() => setSelectedLead(null)}
                className="absolute top-4 right-4 p-1.5 rounded-xl v-text-muted v-row-hover transition-colors"
              >
                <XCircle className="w-5 h-5" />
              </button>

              {/* Header */}
              <div className="flex items-center gap-3.5 mb-4 shrink-0 pr-8">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-blue-500/15 via-cyan-500/15 to-teal-500/20 border v-border flex items-center justify-center text-blue-600 font-semibold text-base uppercase shrink-0">
                  {selectedLead.name.charAt(0)}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="font-display text-base sm:text-lg font-semibold v-text-primary truncate">
                    {selectedLead.name}
                  </h3>
                  <p className="text-xs sm:text-sm v-text-secondary font-medium font-mono flex items-center gap-1.5 mt-0.5 truncate">
                    <Phone className="w-3.5 h-3.5 v-text-muted shrink-0" />
                    {selectedLead.phone_number}
                  </p>
                  {selectedLead.email && (
                    <p className="text-xs v-text-muted mt-0.5 truncate">{selectedLead.email}</p>
                  )}
                </div>
              </div>

              {leadError && <p role="alert" className="text-rose-600 text-xs mb-3">{leadError}</p>}
              {selectedLead.do_not_call && <p role="status" className="text-rose-600 p-3 font-semibold">Do not call · Contact blocked</p>}
              {statusFeedback && (
                <div className="mb-3 p-2.5 bg-emerald-500/12 border border-emerald-500/25 text-emerald-600 text-xs font-semibold rounded-xl flex items-center gap-2 shrink-0">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  {statusFeedback}
                </div>
              )}

              {/* Scrollable Body */}
              <div className="space-y-2.5 overflow-y-auto custom-scrollbar flex-1 pr-1">
                <div className="flex items-center justify-between p-3 v-surface-muted rounded-xl">
                  <span className="text-xs v-text-muted font-semibold">Lead Status</span>
                  <StatusBadge status={selectedLead.status} />
                </div>

                <div className="flex items-center justify-between p-3 v-surface-muted rounded-xl">
                  <span className="text-xs v-text-muted font-semibold">Tenant Space</span>
                  <span className="text-xs font-semibold v-text-primary">
                    {selectedCompany?.name || 'Workspace'}
                  </span>
                </div>

                {selectedLead.created_at && (
                  <div className="flex items-center justify-between p-3 v-surface-muted rounded-xl">
                    <span className="text-xs v-text-muted font-semibold">Added On</span>
                    <span className="text-xs v-text-secondary tabular-nums">
                      {new Date(selectedLead.created_at).toLocaleString([], {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </span>
                  </div>
                )}

                {selectedCampaigns && (
                  <PermissionPanel contact={selectedLead} key={selectedLead._id}
                    onRefresh={() => fetchCustomers(selectedCompanyId)} />
                )}
                {/* LangGraph AI Card */}
                {(selectedLead.confidence_score != null ||
                  selectedLead.sentiment ||
                  selectedLead.review_notes ||
                  selectedLead.last_call_error) && (
                  <div className="p-3.5 sm:p-4 bg-indigo-500/8 border border-indigo-500/20 rounded-xl space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] uppercase font-semibold text-indigo-500 flex items-center gap-1.5 tracking-wider">
                        <Sparkles className="w-3.5 h-3.5" /> LangGraph AI Insights
                      </span>
                      <div className="flex items-center gap-1.5">
                        {selectedLead.sentiment && (
                          <span
                            className={`text-xs font-medium px-2.5 py-0.5 rounded-full border ${
                              selectedLead.sentiment === 'POSITIVE'
                                ? 'bg-emerald-500/12 text-emerald-600 border-emerald-500/25'
                                : selectedLead.sentiment === 'NEGATIVE'
                                ? 'bg-rose-500/12 text-rose-600 border-rose-500/25'
                                : 'v-surface-muted v-text-secondary border-slate-500/20'
                            }`}
                          >
                            {selectedLead.tone_label
                              ? `${selectedLead.tone_label}${
                                  selectedLead.sentiment_score !== undefined
                                    ? ` (${selectedLead.sentiment_score >= 0 ? '+' : ''}${Number(
                                        selectedLead.sentiment_score
                                      ).toFixed(2)})`
                                    : ''
                                }`
                              : selectedLead.sentiment === 'POSITIVE'
                              ? 'Positive'
                              : selectedLead.sentiment === 'NEGATIVE'
                              ? 'Negative'
                              : 'Neutral'}
                          </span>
                        )}
                        {selectedLead.confidence_tier && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full v-surface-elevated v-text-muted uppercase">
                            {selectedLead.confidence_tier} evidence
                          </span>
                        )}
                      </div>
                    </div>

                    {selectedLead.confidence_score != null && (
                      <div className="space-y-2">
                        <div className="flex justify-between text-xs v-text-secondary font-medium">
                          <span>Evidence score</span>
                          <span className="font-semibold v-text-primary tabular-nums">
                            {(selectedLead.confidence_score * 100).toFixed(0)}%
                          </span>
                        </div>
                        <div className="w-full h-2 bg-slate-500/20 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              selectedLead.confidence_score >= 0.8
                                ? 'bg-emerald-500'
                                : selectedLead.confidence_score >= 0.6
                                ? 'bg-amber-500'
                                : 'bg-rose-500'
                            }`}
                            style={{
                              width: `${Math.min(
                                Math.max(selectedLead.confidence_score * 100, 5),
                                100
                              )}%`,
                            }}
                          />
                        </div>

                        {selectedLead.score_breakdown &&
                          Object.keys(selectedLead.score_breakdown).length > 0 && (
                            <div className="grid grid-cols-2 gap-2 pt-1">
                              {[
                                ['intent_clarity', 'Intent Clarity'],
                                ['engagement_depth', 'Dialogue Depth'],
                                ['rubric_alignment', 'Rubric Match'],
                                ['sentiment_alignment', 'Tone Alignment'],
                              ].map(([key, label]) => {
                                const val = selectedLead.score_breakdown[key];
                                if (val === undefined) return null;
                                return (
                                  <div key={key} className="v-surface-elevated rounded-lg px-2.5 py-1.5">
                                    <div className="flex justify-between text-[10px] v-text-muted mb-1">
                                      <span>{label}</span>
                                      <span className="font-semibold v-text-primary tabular-nums">
                                        {Math.round(val * 100)}%
                                      </span>
                                    </div>
                                    <div className="h-1 bg-slate-500/15 rounded-full overflow-hidden">
                                      <div
                                        className="h-full rounded-full bg-indigo-500"
                                        style={{ width: `${Math.round(val * 100)}%` }}
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                      </div>
                    )}

                    {selectedLead.last_call_error && (
                      <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-500 font-medium">
                        Call Failure: {selectedLead.last_call_error}
                      </div>
                    )}

                    {selectedLead.extracted_insights?.evidence_quote && (
                      <blockquote className="my-2 border-l-2 border-teal-500 pl-3 text-xs v-text-secondary break-words">
                        <span className="block font-semibold mb-1">Customer quote</span>
                        “{selectedLead.extracted_insights.evidence_quote}”
                      </blockquote>
                    )}
                    {selectedLead.ai_reasoning && (
                      <div className="v-surface-elevated p-3 rounded-xl space-y-1">
                        <p className="text-[10px] uppercase tracking-wider font-semibold text-indigo-500">
                          AI Evaluation
                        </p>
                        <p className="text-xs v-text-secondary leading-relaxed">
                          {selectedLead.ai_reasoning}
                        </p>
                      </div>
                    )}
                    {selectedLead.review_notes && (
                      <div className="v-surface-elevated p-3 rounded-xl space-y-1">
                        <p className="text-[10px] uppercase tracking-wider font-semibold v-text-muted">
                          Operator Note
                        </p>
                        <p className="text-xs v-text-secondary leading-relaxed">
                          {selectedLead.review_notes}
                        </p>
                      </div>
                    )}

                    {selectedLead.extracted_insights?.recommended_next_action && (
                      <div className="text-[11px] text-indigo-600 font-medium px-2.5 py-2 rounded-lg bg-indigo-500/10 border border-indigo-500/15">
                        Next Step: {selectedLead.extracted_insights.recommended_next_action}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {selectedLead.status !== 'PENDING' && onInspectTranscript && (
                    <button
                      onClick={() => {
                        const target = selectedLead;
                        setSelectedLead(null);
                        onInspectTranscript(target);
                      }}
                      className="flex-1 py-2 px-3 rounded-xl v-surface-muted v-row-hover text-xs font-semibold text-blue-500 flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <span>Open Call Transcript</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {(!selectedCampaigns || selectedLead.call_permission) && !selectedLead.do_not_call && ['PENDING', 'FAILED', 'NEEDS_REVIEW'].includes(selectedLead.status) && (
                    <button
                      type="button"
                      disabled={updatingStatus}
                      onClick={() => handleDialSingleLead(selectedLead)}
                      className="flex-1 py-2 px-3 rounded-xl bg-blue-500/12 text-blue-600 border border-blue-500/25 hover:bg-blue-500/20 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45"
                    >
                      <PhoneForwarded className="w-3.5 h-3.5" />
                      <span>Dial Phone (Vapi)</span>
                    </button>
                  )}
                </div>

                {/* Operator Resolution Note */}
                <div className="pt-1">
                  <label className="block text-[11px] font-semibold v-text-muted uppercase tracking-wider mb-1">
                    Resolution Note (Optional)
                  </label>
                  <input
                    type="text"
                    value={resolutionNote}
                    onChange={(e) => setResolutionNote(e.target.value)}
                    placeholder="Add human review context before updating status..."
                    className="w-full px-3 py-2 text-xs v-input rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                  />
                </div>
              </div>

              {/* Human-in-the-Loop Controls */}
              <div className="mt-4 pt-3.5 border-t v-border shrink-0">
                <p className="text-[11px] font-semibold v-text-muted uppercase tracking-wider mb-2">
                  Human-in-the-loop Actions
                </p>
                <div className="grid grid-cols-2 gap-2 mb-2">
                  <button
                    onClick={() => handleStatusChange('QUALIFIED')}
                    disabled={updatingStatus || selectedLead.status === 'QUALIFIED'}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-emerald-500/12 text-emerald-600 border border-emerald-500/25 hover:bg-emerald-500/20 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <ThumbsUp className="w-3.5 h-3.5" />
                    Mark Qualified
                  </button>
                  <button
                    onClick={() => handleStatusChange('NOT_INTERESTED')}
                    disabled={updatingStatus || selectedLead.status === 'NOT_INTERESTED'}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-rose-500/12 text-rose-600 border border-rose-500/25 hover:bg-rose-500/20 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <ThumbsDown className="w-3.5 h-3.5" />
                    Not Interested
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleStatusChange('PENDING')}
                    disabled={updatingStatus || selectedLead.do_not_call || selectedLead.status === 'PENDING'}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl v-surface-muted v-row-hover v-text-secondary transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset to Pending
                  </button>
                  <button
                    onClick={() => handleDeleteLead(selectedLead._id)}
                    disabled={updatingStatus}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-rose-500/10 text-rose-500 border border-rose-500/20 hover:bg-rose-500/20 transition-colors disabled:opacity-45"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Add Lead / Bulk CSV Import Modal */}
      {showAddLeadModal &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-fade-in"
            onClick={() => setShowAddLeadModal(false)}
          >
            <div
              className="v-surface-elevated rounded-2xl w-full max-w-lg p-6 relative"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                aria-label="Close add lead"
                onClick={() => setShowAddLeadModal(false)}
                className="absolute top-4 right-4 p-1.5 rounded-lg v-text-muted v-row-hover"
              >
                <XCircle className="w-5 h-5" />
              </button>

              <h3 className="font-display text-base sm:text-lg font-semibold v-text-primary mb-1">
                Add Prospects to {selectedCompany?.name || 'Campaign'}
              </h3>
              <p className="text-xs sm:text-sm v-text-muted mb-4">
                Add a single contact or batch import from CSV to dial with your AI voice agent.
              </p>

              {/* Mode Switcher Tabs */}
              <div className="grid grid-cols-2 gap-1.5 p-1 v-surface-muted rounded-xl mb-4">
                <button
                  type="button"
                  onClick={() => {
                    setAddModalMode('single');
                    setAddLeadError('');
                  }}
                  className={`py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    addModalMode === 'single'
                      ? 'v-surface-elevated text-blue-600 shadow-xs'
                      : 'v-text-muted'
                  }`}
                >
                  Single Prospect
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddModalMode('bulk');
                    setAddLeadError('');
                  }}
                  className={`py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    addModalMode === 'bulk'
                      ? 'v-surface-elevated text-blue-600 shadow-xs'
                      : 'v-text-muted'
                  }`}
                >
                  Bulk CSV / Paste
                </button>
              </div>

              {addLeadError && (
                <div className="mb-4 p-3 bg-rose-500/10 border border-rose-500/20 text-rose-500 text-xs font-semibold rounded-xl flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" /> {addLeadError}
                </div>
              )}

              <form onSubmit={handleAddLead} className="space-y-3.5">
                {addModalMode === 'single' ? (
                  <>
                    <div>
                      <label className="block text-xs font-semibold v-text-secondary mb-1">
                        Full Name
                      </label>
                      <input
                        type="text"
                        required
                        value={newLeadName}
                        onChange={(e) => setNewLeadName(e.target.value)}
                        className="w-full px-3.5 py-2 text-xs sm:text-sm v-input rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                        placeholder="e.g. Rahul Sharma"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold v-text-secondary mb-1">
                        Phone Number (E.164 with country code)
                      </label>
                      <input
                        type="text"
                        required
                        value={newLeadPhone}
                        onChange={(e) => setNewLeadPhone(e.target.value)}
                        className="w-full px-3.5 py-2 text-xs sm:text-sm v-input rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500 font-mono"
                        placeholder="e.g. +919876543210"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold v-text-secondary mb-1">
                        Email Address (Optional)
                      </label>
                      <input
                        type="email"
                        value={newLeadEmail}
                        onChange={(e) => setNewLeadEmail(e.target.value)}
                        className="w-full px-3.5 py-2 text-xs sm:text-sm v-input rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                        placeholder="e.g. rahul@example.com"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-semibold v-text-secondary">
                        Paste rows: Name, +Phone, Email
                      </label>
                      <label className="cursor-pointer inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg v-surface-muted text-[11px] font-semibold text-blue-500 hover:underline">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload .csv</span>
                        <input
                          type="file"
                          accept=".csv,.txt"
                          onChange={handleCsvFileSelect}
                          className="hidden"
                        />
                      </label>
                    </div>
                    <textarea
                      rows={5}
                      value={bulkText}
                      onChange={(e) => setBulkText(e.target.value)}
                      className="w-full p-3 text-xs font-mono v-code-box rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/25 resize-none"
                      placeholder={'Rahul Sharma, +919876543210, rahul@example.com\nMaya Lin, +14155550199'}
                    />
                    <div className="flex items-center justify-between text-[11px] v-text-muted">
                      <span>Detected valid contacts:</span>
                      <span className="font-semibold text-blue-500 tabular-nums">
                        {parsedBulkRows.length} {parsedBulkRows.length === 1 ? 'row' : 'rows'} ready
                      </span>
                    </div>
                  </>
                )}

                <div className="pt-1">
                  <button
                    type="submit"
                    disabled={addingLead || (addModalMode === 'bulk' && parsedBulkRows.length === 0)}
                    className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 rounded-xl transition-all shadow-md active:scale-95 disabled:opacity-60 text-xs sm:text-sm"
                  >
                    {addingLead ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                    <span>
                      {addingLead
                        ? 'Importing...'
                        : addModalMode === 'bulk'
                        ? `Import ${parsedBulkRows.length} ${parsedBulkRows.length === 1 ? 'Lead' : 'Leads'}`
                        : 'Add Lead to Campaign'}
                    </span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default Dashboard;
