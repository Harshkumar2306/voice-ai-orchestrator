import { useState, useRef, useEffect, useCallback } from 'react';
import Dashboard from './components/Dashboard';
import AgentsConfig from './components/AgentsConfig';
import CallLogs from './components/CallLogs';
import AuthForm from './components/AuthForm';
import SelectMenu from './components/SelectMenu';
import {
  getMe,
  updateSettings,
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  updatePassword,
  healthCheck,
  getCompanies,
  createCompany,
} from './api';
import {
  LayoutDashboard,
  Settings,
  Bell,
  Search,
  Mic,
  User,
  CreditCard,
  LogOut,
  X,
  ScrollText,
  Loader2,
  Check,
  Menu,
  Moon,
  Sun,
  Plus,
  Building2,
  RefreshCw,
  Bot,
  AlertCircle,
} from 'lucide-react';

function App() {
  const [activeTab, setActiveTab] = useState('campaigns');
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showBillingModal, setShowBillingModal] = useState(false);
  const [showNewCompanyModal, setShowNewCompanyModal] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [coldStartElapsed, setColdStartElapsed] = useState(false);
  const [authConnectionError, setAuthConnectionError] = useState(false);

  // Shared Multi-Tenant Workspace State
  const [companies, setCompanies] = useState([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState(
    () => localStorage.getItem('vocalize_company_id') || ''
  );
  const [companiesError, setCompaniesError] = useState('');
  const [newCompanyName, setNewCompanyName] = useState('');
  const [newCompanyInstructions, setNewCompanyInstructions] = useState('');
  const [creatingCompany, setCreatingCompany] = useState(false);
  const [createCompanyError, setCreateCompanyError] = useState('');

  // Shared WebSocket Telemetry State
  const [wsStatus, setWsStatus] = useState('connecting'); // 'connected' | 'connecting' | 'paused'
  const [lastWsEvent, setLastWsEvent] = useState(null);

  // Password Update State
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);

  // Auth & Settings State
  const [user, setUser] = useState(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [settings, setSettings] = useState({
    email_alerts: false,
    auto_polling: true,
    dark_mode: false,
  });

  // Notifications State
  const [notifications, setNotifications] = useState([]);
  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const notifRef = useRef(null);
  const profileRef = useRef(null);
  const searchInputRef = useRef(null);

  // Apply semantic CSS variable theme globally (including React portals on document.body)
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('theme-switching');
    root.setAttribute('data-theme', settings.dark_mode ? 'dark' : 'light');
    let raf2;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        root.classList.remove('theme-switching');
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      root.classList.remove('theme-switching');
    };
  }, [settings.dark_mode]);

  // Persist selected company ID across reloads
  useEffect(() => {
    if (selectedCompanyId) {
      localStorage.setItem('vocalize_company_id', selectedCompanyId);
    }
  }, [selectedCompanyId]);

  // Keyboard shortcut `/` or Cmd/Ctrl+K focuses global search
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Outside click closes popovers
  useEffect(() => {
    function handleClickOutside(event) {
      if (notifRef.current && !notifRef.current.contains(event.target)) {
        setShowNotifications(false);
      }
      if (profileRef.current && !profileRef.current.contains(event.target)) {
        setShowProfile(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const runCheckAuth = useCallback(async () => {
    const token = localStorage.getItem('token');
    if (token) {
      try {
        const userData = await getMe();
        setUser(userData);
        if (userData.settings) {
          setSettings(userData.settings);
        }
        setAuthConnectionError(false);
      } catch (error) {
        if (error.response?.status === 401 || error.response?.status === 404) {
          localStorage.removeItem('token');
          setUser(null);
          setAuthConnectionError(false);
        } else {
          setAuthConnectionError(true);
        }
      }
    }
    setIsAuthLoading(false);
  }, []);

  const checkAuth = useCallback(async () => {
    setIsAuthLoading(true);
    setColdStartElapsed(false);
    setAuthConnectionError(false);
    await runCheckAuth();
  }, [runCheckAuth]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      runCheckAuth();
    });
    return () => cancelAnimationFrame(id);
  }, [runCheckAuth]);

  // Keep-alive heartbeat every 10 min for Render free tier
  useEffect(() => {
    const heartbeat = setInterval(() => {
      healthCheck();
    }, 10 * 60 * 1000);
    return () => clearInterval(heartbeat);
  }, []);

  // Cold-start detection after 2.5s
  useEffect(() => {
    if (!isAuthLoading) return undefined;
    const timer = setTimeout(() => {
      setColdStartElapsed(true);
    }, 2500);
    return () => clearTimeout(timer);
  }, [isAuthLoading]);

  const isColdStarting = isAuthLoading && coldStartElapsed;

  const fetchNotifications = useCallback(async () => {
    try {
      const data = await getNotifications();
      setNotifications(data.notifications || []);
    } catch (e) {
      console.error('Failed to fetch notifications', e);
    }
  }, []);

  const fetchCompanies = useCallback(async () => {
    setCompaniesError('');
    try {
      const data = await getCompanies();
      const list = data.companies || [];
      setCompanies(list);
      setSelectedCompanyId((prev) => {
        if (prev && list.some((c) => c._id === prev)) return prev;
        return list.length > 0 ? list[0]._id : '';
      });
    } catch {
      setCompaniesError('Failed to load tenant spaces. Please verify backend status.');
    }
  }, []);

  // Load companies & notifications when authenticated
  useEffect(() => {
    if (!user) return undefined;
    const id = requestAnimationFrame(() => {
      fetchCompanies();
      fetchNotifications();
    });
    if (!settings.auto_polling) {
      return () => cancelAnimationFrame(id);
    }
    const intervalId = setInterval(() => {
      fetchNotifications();
    }, 12000);
    return () => {
      cancelAnimationFrame(id);
      clearInterval(intervalId);
    };
  }, [user, settings.auto_polling, fetchCompanies, fetchNotifications]);

  // Single shared persistent WebSocket for live lead & call updates
  useEffect(() => {
    if (!user || !settings.auto_polling) return undefined;

    let ws;
    let reconnectTimeout;
    let heartbeatInterval;
    let attempt = 0;
    let isDisposed = false;

    const connectWebSocket = () => {
      if (isDisposed) return;
      setWsStatus('connecting');
      const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:8000/api';
      const wsUrl = apiUrl.replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws/leads';

      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        attempt = 0;
        if (user.capabilities?.authenticated_socket) {
          ws.send(localStorage.getItem('token') || '');
        } else {
          setWsStatus('connected');
        }
        clearInterval(heartbeatInterval);
        heartbeatInterval = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send('ping');
          }
        }, 30000);
      };

      ws.onmessage = (event) => {
        if (event.data === 'ready') {
          setWsStatus('connected');
          return;
        }
        if (event.data === 'pong') return;
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'lead_updated') {
            setLastWsEvent({ ...data, _ts: Date.now() });
            if (data.notification) {
              fetchNotifications();
            }
          }
        } catch (e) {
          console.error('WebSocket parsing error', e);
        }
      };

      ws.onclose = (event) => {
        clearInterval(heartbeatInterval);
        if (isDisposed) return;
        if (event.code === 1008) {
          runCheckAuth();
          return;
        }
        setWsStatus('connecting');
        const httpHealthUrl = apiUrl.replace(/\/+$/, '') + '/health';
        fetch(httpHealthUrl).catch(() => {});

        const delay = Math.min(1000 * 2 ** attempt, 30000);
        reconnectTimeout = setTimeout(() => {
          attempt += 1;
          connectWebSocket();
        }, delay);
      };
    };

    connectWebSocket();

    return () => {
      isDisposed = true;
      clearTimeout(reconnectTimeout);
      clearInterval(heartbeatInterval);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [user, settings.auto_polling, fetchNotifications, runCheckAuth]);

  const handleLogout = () => {
    localStorage.removeItem('token');
    setUser(null);
    setAuthConnectionError(false);
    localStorage.removeItem('vocalize_company_id');
    setCompanies([]);
    setSelectedCompanyId('');
    setNotifications([]);
    setSearchQuery('');
    setLastWsEvent(null);
    setActiveTab('campaigns');
    setShowNotifications(false);
    setShowProfile(false);
    setShowSettings(false);
    setShowProfileModal(false);
    setShowBillingModal(false);
    setShowNewCompanyModal(false);
    setNewCompanyName('');
    setNewCompanyInstructions('');
    setShowMobileMenu(false);
    setIsChangingPassword(false);
    setOldPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordError('');
    setPasswordSuccess('');
  };

  const handleSearch = (e) => {
    setSearchQuery(e.target.value);
    setIsSearching(true);
    setTimeout(() => setIsSearching(false), 300);
  };

  const handleToggleSetting = async (key) => {
    const newSettings = { ...settings, [key]: !settings[key] };
    setSettings(newSettings);
    try {
      await updateSettings(newSettings);
    } catch (e) {
      console.error('Failed to update settings', e);
      setSettings(settings);
    }
  };

  const handleMarkRead = async (id, e) => {
    e.stopPropagation();
    try {
      await markNotificationRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n._id === id ? { ...n, is_read: true } : n))
      );
    } catch (e2) {
      console.error(e2);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    } catch (e) {
      console.error(e);
    }
  };

  const handleCreateCompany = async (e) => {
    e.preventDefault();
    if (!newCompanyName.trim() || !newCompanyInstructions.trim()) {
      setCreateCompanyError('Please provide both workspace name and voice instructions.');
      return;
    }
    setCreatingCompany(true);
    setCreateCompanyError('');
    try {
      const res = await createCompany(newCompanyName.trim(), newCompanyInstructions.trim());
      if (res.company) {
        setCompanies((prev) => [...prev, res.company]);
        setSelectedCompanyId(res.company._id);
      }
      setShowNewCompanyModal(false);
      setNewCompanyName('');
      setNewCompanyInstructions('');
    } catch (err) {
      setCreateCompanyError(
        err.response?.data?.detail || 'Could not create workspace. Please retry.'
      );
    } finally {
      setCreatingCompany(false);
    }
  };

  const handleCompanyInstructionsSaved = (companyId, updatedInstructions) => {
    setCompanies((prev) =>
      prev.map((c) =>
        c._id === companyId ? { ...c, instructions: updatedInstructions } : c
      )
    );
  };

  const handleUpdatePassword = async (e) => {
    e.preventDefault();
    setPasswordError('');
    setPasswordSuccess('');

    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('Password must be at least 8 characters');
      return;
    }

    setIsUpdatingPassword(true);
    try {
      await updatePassword({
        current_password: oldPassword,
        new_password: newPassword,
      });
      handleLogout();
      window.alert('Password updated. Sign in again with your new password.');
    } catch (err) {
      setPasswordError(err.response?.data?.detail || 'Failed to update password');
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  if (isAuthLoading) {
    return (
      <div className="min-h-[100dvh] v-shell-bg flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-blue-600 via-cyan-500 to-teal-400 flex items-center justify-center shadow-xl shadow-blue-500/25 mb-5">
          <Mic className="w-8 h-8 text-white" />
        </div>
        <div className="flex items-center gap-2.5 mb-2">
          <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
          <h2 className="font-display text-lg font-semibold v-text-primary tracking-tight">
            Connecting to Voice AI Orchestrator
          </h2>
        </div>
        {isColdStarting ? (
          <div className="mt-4 max-w-sm px-5 py-4 v-surface rounded-2xl text-xs animate-fade-in space-y-1.5">
            <p className="font-semibold text-blue-600">Cloud Server Waking Up</p>
            <p className="v-text-secondary leading-relaxed">
              Free-tier cloud servers spin down after 15 minutes of inactivity. Your backend container is booting now (~30s).
            </p>
          </div>
        ) : (
          <p className="text-xs v-text-muted">Initializing your secure voice workspace...</p>
        )}
      </div>
    );
  }

  if (authConnectionError && !user) {
    return (
      <div className="min-h-[100dvh] v-shell-bg flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-md w-full v-surface-elevated rounded-3xl p-7 space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/10 text-amber-500 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h2 className="font-display text-lg font-semibold v-text-primary">
            Backend Still Waking Up
          </h2>
          <p className="text-xs sm:text-sm v-text-secondary leading-relaxed">
            Your session token is saved, but the cloud API did not respond in time. Retry to reconnect without signing in again.
          </p>
          <div className="flex items-center gap-2.5 pt-2">
            <button
              onClick={checkAuth}
              className="flex-1 py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5"
            >
              <RefreshCw className="w-4 h-4" /> Retry Connection
            </button>
            <button
              onClick={handleLogout}
              className="py-2.5 px-4 v-surface-muted rounded-xl text-xs sm:text-sm font-semibold v-text-secondary"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthForm
        onAuthSuccess={(userData) => {
          setUser(userData);
          if (userData.settings) setSettings(userData.settings);
        }}
      />
    );
  }

  const getInitials = (name) => {
    if (!name) return 'U';
    return name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .substring(0, 2)
      .toUpperCase();
  };

  const effectiveWsStatus = !settings.auto_polling ? 'paused' : wsStatus;

  const navItems = [
    {
      id: 'campaigns',
      label: 'Campaigns',
      shortLabel: 'Campaigns',
      icon: LayoutDashboard,
      accent: 'text-blue-600',
    },
    {
      id: 'agents',
      label: 'Agent Studio',
      shortLabel: 'Studio',
      icon: Bot,
      accent: 'text-indigo-500',
    },
    {
      id: 'logs',
      label: 'Call Logs',
      shortLabel: 'Logs',
      icon: ScrollText,
      accent: 'text-orange-500',
    },
  ];

  const handleInspectTranscript = (customer) => {
    setSearchQuery(customer?.phone_number || customer?.name || '');
    setActiveTab('logs');
  };

  return (
    <div className="v-desktop-shell v-shell-bg flex flex-col relative overflow-x-clip">
      {/* Global Top Command Bar */}
      <header className="v-header sticky top-0 z-40 shrink-0">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-3">
          {/* Left: Mobile Drawer Trigger + Brand */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              onClick={() => setShowMobileMenu(!showMobileMenu)}
              className="p-2 -ml-1 rounded-xl v-text-muted hover:text-blue-500 v-row-hover lg:hidden transition-colors shrink-0"
              aria-label="Toggle navigation"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div
              className="flex items-center gap-2 sm:gap-2.5 cursor-pointer group shrink-0"
              onClick={() => setActiveTab('campaigns')}
            >
              <div className="w-8 h-8 sm:w-9 sm:h-9 bg-gradient-to-br from-blue-600 via-cyan-500 to-teal-400 rounded-xl flex items-center justify-center shadow-md shadow-blue-500/20 group-hover:scale-105 transition-transform shrink-0">
                <Mic className="w-4 h-4 text-white" />
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-sm sm:text-base font-semibold v-text-primary tracking-tight leading-none whitespace-nowrap">
                  Voice AI
                </h1>
                <p className="hidden sm:block text-[10px] uppercase font-medium v-text-muted tracking-[0.14em] leading-none mt-1">
                  Orchestrator
                </p>
              </div>
            </div>
          </div>

          {/* Center Global Search */}
          <div className="hidden md:flex flex-1 max-w-md mx-2">
            <div className="relative w-full">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 v-text-muted pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={handleSearch}
                placeholder="Search leads, phones, transcripts... (⌘K)"
                className="w-full pl-10 pr-9 py-2 v-input rounded-full text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500 transition-all"
              />
              {isSearching ? (
                <div className="absolute right-3.5 top-1/2 -translate-y-1/2">
                  <Loader2 className="w-3.5 h-3.5 text-blue-500 animate-spin" />
                </div>
              ) : (
                searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full v-text-muted hover:text-blue-500 transition-colors"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )
              )}
            </div>
          </div>

          {/* Right Controls */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {/* Quick Theme Switch */}
            <button
              onClick={() => handleToggleSetting('dark_mode')}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl v-text-muted hover:text-blue-500 v-row-hover flex items-center justify-center transition-colors shrink-0"
              aria-label="Toggle dark mode"
              title={settings.dark_mode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {settings.dark_mode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* Notifications */}
            <div className="relative" ref={notifRef}>
              <button
                onClick={() => {
                  setShowProfile(false);
                  setShowNotifications((prev) => !prev);
                }}
                className={`relative w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center transition-colors shrink-0 ${
                  showNotifications
                    ? 'bg-blue-500/15 text-blue-600'
                    : 'v-text-muted hover:text-blue-500 v-row-hover'
                }`}
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute top-0.5 right-0.5 min-w-[16px] h-[16px] px-1 text-[10px] font-semibold bg-rose-500 text-white rounded-full flex items-center justify-center shadow-sm">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {showNotifications && (
                <div className="fixed inset-x-3 top-16 sm:inset-x-auto sm:top-auto sm:absolute sm:right-0 sm:mt-2 sm:w-80 max-h-[calc(100dvh-5rem)] rounded-2xl v-surface-elevated overflow-hidden z-50 animate-fade-in flex flex-col">
                  <div className="p-3.5 border-b v-border v-surface-muted flex justify-between items-center">
                    <div className="flex items-center gap-2">
                      <Bell className="w-4 h-4 text-blue-500" />
                      <h3 className="font-semibold text-xs sm:text-sm v-text-primary">
                        Notifications
                      </h3>
                      {unreadCount > 0 && (
                        <span className="text-[10px] bg-blue-500/15 text-blue-500 font-semibold px-1.5 py-0.5 rounded-full">
                          {unreadCount} new
                        </span>
                      )}
                    </div>
                    {unreadCount > 0 && (
                      <button
                        onClick={handleMarkAllRead}
                        className="text-xs text-blue-500 font-medium hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto custom-scrollbar divide-y v-border">
                    {notifications.length === 0 ? (
                      <div className="p-8 text-center">
                        <Bell className="w-7 h-7 v-text-muted mx-auto mb-2 opacity-60" />
                        <p className="text-xs v-text-muted">No notifications yet</p>
                      </div>
                    ) : (
                      notifications.map((notif) => (
                        <div
                          key={notif._id}
                          className={`p-3.5 transition-colors ${
                            !notif.is_read ? 'bg-blue-500/5' : ''
                          }`}
                        >
                          <div className="flex justify-between items-start gap-2">
                            <div className="flex-1 min-w-0">
                              <p
                                className={`text-xs font-semibold ${
                                  notif.type === 'error'
                                    ? 'text-rose-500'
                                    : notif.type === 'warning'
                                    ? 'text-amber-500'
                                    : notif.type === 'success'
                                    ? 'text-emerald-500'
                                    : 'text-blue-500'
                                }`}
                              >
                                {notif.title}
                              </p>
                              <p className="text-xs v-text-secondary mt-0.5 line-clamp-2">
                                {notif.message}
                              </p>
                              <p className="text-[10px] v-text-muted mt-1">
                                {new Date(notif.created_at).toLocaleString([], {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                })}
                              </p>
                            </div>
                            {!notif.is_read && (
                              <button
                                onClick={(e) => handleMarkRead(notif._id, e)}
                                className="p-1 v-text-muted hover:text-blue-500 rounded-lg v-row-hover transition-colors"
                                title="Mark read"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Settings */}
            <button
              onClick={() => setShowSettings(true)}
              className="w-8 h-8 sm:w-9 sm:h-9 v-text-muted hover:text-blue-500 v-row-hover rounded-xl flex items-center justify-center transition-colors shrink-0"
              aria-label="Settings"
              title="Settings"
            >
              <Settings className="w-4 h-4" />
            </button>

            {/* User Profile */}
            <div className="relative" ref={profileRef}>
              <button
                onClick={() => {
                  setShowNotifications(false);
                  setShowProfile((prev) => !prev);
                }}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-tr from-blue-600/15 via-cyan-500/15 to-teal-500/20 flex items-center justify-center border v-border hover:border-blue-400 transition-all shrink-0"
                aria-label="User Profile"
              >
                <span className="text-blue-600 font-semibold text-xs">
                  {getInitials(user.full_name)}
                </span>
              </button>

              {showProfile && (
                <div className="absolute right-0 mt-2 w-60 max-w-[calc(100vw-1.5rem)] rounded-2xl v-surface-elevated py-2 z-50 animate-fade-in">
                  <div className="px-4 py-3 border-b v-border v-surface-muted -mt-2 mb-1.5">
                    <p className="text-xs font-semibold truncate v-text-primary">
                      {user.full_name}
                    </p>
                    <p className="text-[11px] v-text-muted truncate">{user.email}</p>
                    <span className="inline-block mt-1.5 px-2 py-0.5 bg-blue-500/10 text-blue-500 text-[10px] font-semibold uppercase rounded-md border border-blue-500/20">
                      {user.role || 'Admin'}
                    </span>
                  </div>
                  <button
                    onClick={() => {
                      setShowProfileModal(true);
                      setShowProfile(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2 text-xs font-medium v-text-secondary v-row-hover transition-colors"
                  >
                    <User className="w-4 h-4 text-blue-500" /> My Profile
                  </button>
                  <button
                    onClick={() => {
                      setShowBillingModal(true);
                      setShowProfile(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2 text-xs font-medium v-text-secondary v-row-hover transition-colors"
                  >
                    <CreditCard className="w-4 h-4 text-indigo-500" /> Plan &amp; Quota
                  </button>
                  <div className="border-t v-border my-1 pt-1">
                    <button
                      onClick={handleLogout}
                      className="w-full flex items-center gap-2.5 px-4 py-2 text-xs font-semibold text-rose-500 hover:bg-rose-500/10 transition-colors"
                    >
                      <LogOut className="w-4 h-4" /> Sign Out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Slide-Out Drawer */}
      {showMobileMenu && (
        <div className="fixed inset-0 z-[900] flex lg:hidden animate-fade-in">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
            onClick={() => setShowMobileMenu(false)}
          />
          <div className="relative w-72 max-w-[82vw] v-surface-elevated h-full p-5 flex flex-col z-10 border-r v-border overflow-y-auto custom-scrollbar">
            <div className="flex items-center justify-between pb-4 border-b v-border">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-600 to-teal-500 flex items-center justify-center text-white">
                  <Mic className="w-4 h-4" />
                </div>
                <span className="font-display font-semibold v-text-primary text-sm">
                  Voice AI Orchestrator
                </span>
              </div>
              <button
                onClick={() => setShowMobileMenu(false)}
                className="p-1.5 rounded-lg v-text-muted v-row-hover"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Tenant Workspace Switcher in Mobile Drawer */}
            <div className="mt-4 pb-4 border-b v-border space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider v-text-muted">
                  Tenant Workspace
                </span>
                <button
                  onClick={() => {
                    setCreateCompanyError('');
                    setShowNewCompanyModal(true);
                    setShowMobileMenu(false);
                  }}
                  className="text-[11px] font-semibold text-blue-500 flex items-center gap-0.5 hover:underline"
                >
                  <Plus className="w-3 h-3" /> New
                </button>
              </div>
              <SelectMenu
                value={selectedCompanyId}
                onChange={(val) => setSelectedCompanyId(val)}
                options={companies.map((c) => ({ value: c._id, label: c.name }))}
                placeholder="Select Tenant"
                emptyMessage="No workspaces yet — tap + New"
                ariaLabel="Select tenant workspace"
              />
            </div>

            <nav className="mt-4 space-y-1.5 flex-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveTab(item.id);
                      setShowMobileMenu(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all border ${
                      isActive
                        ? 'bg-blue-500/12 text-blue-600 border-blue-500/25'
                        : 'border-transparent v-text-secondary v-row-hover'
                    }`}
                  >
                    <Icon className={`w-4 h-4 ${isActive ? item.accent : 'v-text-muted'}`} />
                    {item.label}
                  </button>
                );
              })}
            </nav>

            <button
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-2 py-2.5 text-xs font-semibold text-rose-500 bg-rose-500/10 border border-rose-500/20 rounded-xl"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>
        </div>
      )}

      {/* Main Workspace Frame */}
      <div className="v-desktop-frame v-main-safe-pad flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 pt-3 sm:pt-4 flex gap-5">
        {/* Unified Desktop Command Sidebar */}
        <aside className="hidden lg:flex w-64 shrink-0 min-h-0">
          <div className="v-surface rounded-2xl p-3.5 flex flex-col justify-between w-full h-full overflow-y-auto custom-scrollbar">
            <div className="space-y-4">
              {/* Tenant Space Switcher */}
              <div className="pb-3.5 border-b v-border space-y-2.5 relative z-20">
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider v-text-muted flex items-center gap-1.5">
                    <Building2 className="w-3 h-3 text-blue-500" /> Workspace
                  </span>
                  <button
                    onClick={() => {
                      setCreateCompanyError('');
                      setShowNewCompanyModal(true);
                    }}
                    className="text-[11px] font-semibold text-blue-500 hover:underline flex items-center gap-0.5"
                    title="Create new tenant workspace"
                  >
                    <Plus className="w-3 h-3" /> New
                  </button>
                </div>
                <SelectMenu
                  value={selectedCompanyId}
                  onChange={(val) => setSelectedCompanyId(val)}
                  options={companies.map((c) => ({ value: c._id, label: c.name }))}
                  placeholder="Select Tenant Space"
                  emptyMessage="No workspaces yet — click + New"
                  ariaLabel="Select workspace"
                />
                {companiesError && (
                  <p className="text-[11px] text-rose-500 font-medium">{companiesError}</p>
                )}
              </div>

              {/* Primary Navigation */}
              <div className="space-y-1.5">
                <span className="px-2 text-[10px] font-semibold uppercase tracking-wider v-text-muted block">
                  Operations
                </span>
                <nav className="space-y-1">
                  {navItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => setActiveTab(item.id)}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all text-xs sm:text-sm font-semibold border ${
                          isActive
                            ? 'bg-blue-500/12 text-blue-600 border-blue-500/25 shadow-xs'
                            : 'v-text-secondary v-row-hover border-transparent'
                        }`}
                      >
                        <Icon className={`w-4 h-4 ${isActive ? item.accent : 'v-text-muted'}`} />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </nav>
              </div>
            </div>

            {/* Integrated Stream Telemetry Footer */}
            <div className="pt-3.5 border-t v-border space-y-1.5 text-xs">
              <div className="flex items-center justify-between px-0.5">
                <span className="font-semibold v-text-primary text-[11px]">Telemetry Stream</span>
                <span
                  className={`w-2 h-2 rounded-full ${
                    effectiveWsStatus === 'connected'
                      ? 'bg-emerald-500 animate-pulse'
                      : effectiveWsStatus === 'paused'
                      ? 'bg-slate-400'
                      : 'bg-amber-500 animate-pulse'
                  }`}
                />
              </div>
              <p className="text-[11px] v-text-muted leading-relaxed px-0.5">
                {effectiveWsStatus === 'connected'
                  ? 'WebSocket live. LangGraph updates stream automatically.'
                  : effectiveWsStatus === 'paused'
                  ? 'Auto-polling paused in Settings. Use Refresh to sync.'
                  : 'Connecting to backend WebSocket stream...'}
              </p>
            </div>
          </div>
        </aside>

        {/* Active Page Canvas */}
        <main className="v-desktop-pane flex-1 min-w-0 flex flex-col">
          {activeTab === 'campaigns' && (
            <Dashboard
              selectedCampaigns={user.capabilities?.selected_campaigns === true}
              key={selectedCompanyId}
              companies={companies}
              selectedCompanyId={selectedCompanyId}
              onSelectCompany={setSelectedCompanyId}
              globalSearch={searchQuery}
              lastWsEvent={lastWsEvent}
              onInspectTranscript={handleInspectTranscript}
            />
          )}
          {activeTab === 'agents' && (
            <AgentsConfig
              key={selectedCompanyId}
              companies={companies}
              selectedCompanyId={selectedCompanyId}
              onSelectCompany={setSelectedCompanyId}
              onInstructionsSaved={handleCompanyInstructionsSaved}
            />
          )}
          {activeTab === 'logs' && (
            <CallLogs
              key={selectedCompanyId}
              companies={companies}
              selectedCompanyId={selectedCompanyId}
              onSelectCompany={setSelectedCompanyId}
              globalSearch={searchQuery}
              lastWsEvent={lastWsEvent}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Dock */}
      <nav className="v-safe-bottom fixed bottom-0 left-0 right-0 z-30 lg:hidden v-header border-t v-border px-2 pt-1.5 flex items-center justify-around">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center py-1 px-4 rounded-xl transition-all ${
                isActive ? 'text-blue-600 font-semibold' : 'v-text-muted font-medium'
              }`}
            >
              <Icon className={`w-5 h-5 ${isActive ? 'scale-105' : ''} transition-transform`} />
              <span className="text-[10px] mt-0.5">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Settings Modal */}
      {showSettings && (
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs animate-fade-in"
          onClick={() => setShowSettings(false)}
        >
          <div
            className="rounded-2xl v-surface-elevated w-full max-w-md max-h-[90dvh] overflow-y-auto custom-scrollbar p-5 sm:p-6 relative"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setShowSettings(false)}
              className="absolute top-4 right-4 p-1.5 rounded-lg v-text-muted v-row-hover transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
            <h2 className="font-display text-lg font-semibold mb-5 flex items-center gap-2 v-text-primary">
              <Settings className="w-5 h-5 text-blue-500" />
              Workspace Settings
            </h2>

            <div className="space-y-3">
              {[
                {
                  key: 'auto_polling',
                  title: 'Real-Time Sync',
                  desc: 'Keep WebSocket live stream & notification polling active',
                },
                {
                  key: 'dark_mode',
                  title: 'Dark Studio Theme',
                  desc: 'Obsidian telemetry palette for low-light operations',
                },
              ].map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between p-3.5 rounded-xl v-surface-muted"
                >
                  <div className="pr-4">
                    <p className="font-semibold text-sm v-text-primary">{item.title}</p>
                    <p className="text-xs v-text-muted mt-0.5">{item.desc}</p>
                  </div>
                  <button
                    role="switch"
                    aria-checked={settings[item.key]}
                    aria-label={item.title}
                    onClick={() => handleToggleSetting(item.key)}
                    className={`w-11 h-6 rounded-full relative cursor-pointer transition-colors shrink-0 ${
                      settings[item.key] ? 'bg-blue-600' : 'bg-slate-400/50'
                    }`}
                  >
                    <span
                      className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all shadow-sm ${
                        settings[item.key] ? 'left-6' : 'left-1'
                      }`}
                    />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Create Tenant Workspace Modal */}
      {showNewCompanyModal && (
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs animate-fade-in"
          onClick={() => setShowNewCompanyModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="New Tenant Space"
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto custom-scrollbar p-5 sm:p-6 rounded-2xl v-surface-elevated relative"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              aria-label="Close modal"
              onClick={() => setShowNewCompanyModal(false)}
              className="absolute top-4 right-4 p-1.5 rounded-lg v-text-muted v-row-hover"
            >
              <X className="w-5 h-5" />
            </button>
            <h2 className="font-display text-lg font-semibold v-text-primary mb-1 flex items-center gap-2">
              <Building2 className="w-5 h-5 text-blue-500" /> New Tenant Space
            </h2>
            <p className="text-xs v-text-muted mb-5">
              Create an isolated workspace with its own lead directory, voice prompt, and call logs.
            </p>

            {createCompanyError && (
              <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-500 text-xs font-medium">
                {createCompanyError}
              </div>
            )}

            <form onSubmit={handleCreateCompany} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold v-text-secondary mb-1">
                  Company / Tenant Name
                </label>
                <input
                  type="text"
                  required
                  value={newCompanyName}
                  onChange={(e) => setNewCompanyName(e.target.value)}
                  placeholder="e.g. Skyline Commercial Advisors"
                  className="w-full px-3.5 py-2 text-xs sm:text-sm v-input rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold v-text-secondary mb-1">
                  Initial AI Voice Agent Prompt
                </label>
                <textarea
                  rows={4}
                  required
                  value={newCompanyInstructions}
                  onChange={(e) => setNewCompanyInstructions(e.target.value)}
                  placeholder="You are calling on behalf of Skyline Commercial Advisors. Ask if they are seeking office space or investment properties..."
                  className="w-full px-3.5 py-2.5 text-xs font-mono v-input rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500 resize-none"
                />
              </div>
              <button
                type="submit"
                disabled={creatingCompany}
                className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {creatingCompany ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                <span>{creatingCompany ? 'Creating...' : 'Create Workspace'}</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Profile Modal */}
      {showProfileModal && (
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs animate-fade-in"
          onClick={() => {
            setShowProfileModal(false);
            setIsChangingPassword(false);
            setPasswordError('');
            setPasswordSuccess('');
          }}
        >
          <div
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto custom-scrollbar p-5 sm:p-6 rounded-2xl v-surface-elevated relative"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => {
                setShowProfileModal(false);
                setIsChangingPassword(false);
                setPasswordError('');
                setPasswordSuccess('');
              }}
              className="absolute top-4 right-4 p-1.5 rounded-lg v-text-muted v-row-hover"
            >
              <X className="w-5 h-5" />
            </button>
            <h2 className="font-display text-base sm:text-lg font-semibold mb-5 flex items-center gap-2 v-text-primary">
              <User className="w-5 h-5 text-blue-500" /> My Profile
            </h2>
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold v-text-muted uppercase tracking-wider mb-1">
                  Full Name
                </label>
                <div className="p-3 rounded-xl v-surface-muted text-sm font-medium v-text-primary">
                  {user?.full_name}
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold v-text-muted uppercase tracking-wider mb-1">
                  Email Address
                </label>
                <div className="p-3 rounded-xl v-surface-muted text-sm font-medium v-text-primary">
                  {user?.email}
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold v-text-muted uppercase tracking-wider mb-1">
                  Account Role
                </label>
                <div className="p-3 rounded-xl v-surface-muted text-sm font-medium v-text-primary uppercase">
                  {user?.role || 'Admin'}
                </div>
              </div>

              {!isChangingPassword ? (
                <button
                  onClick={() => setIsChangingPassword(true)}
                  className="mt-2 w-full py-2.5 px-4 v-surface-muted v-row-hover rounded-xl text-xs font-semibold v-text-primary transition-colors"
                >
                  Change Password
                </button>
              ) : (
                <form
                  onSubmit={handleUpdatePassword}
                  className="mt-4 pt-4 border-t v-border space-y-3"
                >
                  <h3 className="text-xs font-semibold v-text-secondary uppercase tracking-wider">
                    Update Password
                  </h3>

                  {passwordError && (
                    <div className="p-2.5 bg-rose-500/10 text-rose-500 text-xs rounded-xl border border-rose-500/20 font-medium">
                      {passwordError}
                    </div>
                  )}
                  {passwordSuccess && (
                    <div className="p-2.5 bg-emerald-500/10 text-emerald-500 text-xs rounded-xl border border-emerald-500/20 font-medium">
                      {passwordSuccess}
                    </div>
                  )}

                  <input
                    type="password"
                    placeholder="Current Password"
                    required
                    value={oldPassword}
                    onChange={(e) => setOldPassword(e.target.value)}
                    className="w-full px-3.5 py-2 v-input rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                  />
                  <input
                    type="password"
                    placeholder="New Password (min 8 characters)"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3.5 py-2 v-input rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                  />
                  <input
                    type="password"
                    placeholder="Confirm New Password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full px-3.5 py-2 v-input rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                  />
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setIsChangingPassword(false);
                        setOldPassword('');
                        setNewPassword('');
                        setConfirmPassword('');
                        setPasswordError('');
                        setPasswordSuccess('');
                      }}
                      className="flex-1 py-2 px-3 v-surface-muted rounded-xl text-xs font-semibold v-text-secondary"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isUpdatingPassword}
                      className="flex-1 py-2 px-3 bg-blue-600 text-white rounded-xl text-xs font-semibold hover:bg-blue-700 disabled:opacity-70"
                    >
                      {isUpdatingPassword ? 'Saving...' : 'Save Password'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Billing & Plan Modal */}
      {showBillingModal && (
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs animate-fade-in"
          onClick={() => setShowBillingModal(false)}
        >
          <div
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto custom-scrollbar p-5 sm:p-6 rounded-2xl v-surface-elevated relative"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setShowBillingModal(false)}
              className="absolute top-4 right-4 p-1.5 rounded-lg v-text-muted v-row-hover"
            >
              <X className="w-5 h-5" />
            </button>
            <h2 className="font-display text-base sm:text-lg font-semibold mb-5 flex items-center gap-2 v-text-primary">
              <CreditCard className="w-5 h-5 text-indigo-500" /> Workspace Capabilities
            </h2>
            <div className="p-4 rounded-xl border border-indigo-500/25 bg-indigo-500/10 mb-5">
              <p className="text-xs font-semibold text-indigo-500">
                Multi-Tenant Voice AI Orchestrator
              </p>
              <p className="text-xs v-text-secondary mt-0.5">
                Vapi PSTN + Browser WebRTC + LangGraph Evaluation Active
              </p>
            </div>
            <div className="space-y-3 divide-y v-border text-xs">
              <div className="flex justify-between items-center pt-2">
                <span className="v-text-muted">Active Tenant Spaces</span>
                <span className="font-semibold v-text-primary tabular-nums">
                  {companies.length}
                </span>
              </div>
              <div className="flex justify-between items-center pt-2">
                <span className="v-text-muted">LangGraph Pipeline Nodes</span>
                <span className="font-semibold text-emerald-500">5 Nodes + Fallbacks</span>
              </div>
              <div className="flex justify-between items-center pt-2">
                <span className="v-text-muted">Real-Time Sync</span>
                <span className="font-semibold v-text-primary">{effectiveWsStatus}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
