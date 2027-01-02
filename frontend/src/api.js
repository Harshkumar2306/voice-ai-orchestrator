import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000/api';

const api = axios.create({
  baseURL: API_URL,
  timeout: 60000, // 60s timeout to allow free-tier cold starts to boot
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Automatic retry interceptor for free-tier cold starts (502, 503, 504, or network errors)
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;
    if (Array.isArray(error.response?.data?.detail)) {
      error.response.data.detail = error.response.data.detail.map(item => item.msg).join(' · ');
    }
    if (!config || axios.isCancel(error) || !['get', 'head'].includes(config.method)) {
      return Promise.reject(error);
    }

    const isColdStartError =
      !error.response ||
      [502, 503, 504, 524].includes(error.response?.status) ||
      error.code === 'ECONNABORTED' ||
      error.message?.includes('Network Error');

    config.__retryCount = config.__retryCount || 0;

    if (isColdStartError && config.__retryCount < 3) {
      config.__retryCount += 1;
      const delay = config.__retryCount * 2000;
      console.warn(
        `[ColdStart] Cloud server waking up. Retrying request (${config.__retryCount}/3) in ${delay}ms...`
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
      return api(config);
    }

    return Promise.reject(error);
  }
);

export const healthCheck = async () => {
  try {
    const response = await api.get('/health', { timeout: 15000 });
    return response.data;
  } catch {
    return null;
  }
};

export const login = async (email, password) => {
  const response = await api.post('/auth/login', { email, password });
  return response.data;
};

export const register = async (full_name, email, password) => {
  const response = await api.post('/auth/register', { full_name, email, password });
  return response.data;
};

export const getMe = async () => {
  const response = await api.get('/auth/me');
  return response.data;
};

export const getCompanies = async () => {
  const response = await api.get('/companies');
  return response.data;
};

export const createCompany = async (name, instructions) => {
  const response = await api.post('/companies', { name, instructions });
  return response.data;
};

export const getCustomers = async (companyId) => {
  const response = await api.get(`/customers/${companyId}`);
  return response.data;
};

export const setCallPermission = async (customerId, permitted, reference) => {
  const response = await api.put(`/customers/${customerId}/call-permission`, { permitted, reference });
  return response.data;
};

export const triggerCampaign = async (companyId, customerIds) => {
  // Use a distinct route so an older server can never silently ignore a selection.
  const response = await api.post('/campaign/trigger-selected', { company_id: companyId, customer_ids: customerIds });
  return response.data;
};

export const triggerWorkspaceCampaign = async (companyId) => {
  const response = await api.post('/campaign/trigger', { company_id: companyId });
  return response.data;
};

export const callSingleCustomer = async (customerId) => {
  const response = await api.post(`/customers/${customerId}/call`);
  return response.data;
};

export const getCallLogs = async (companyId) => {
  const response = await api.get(`/call-logs/${companyId}`);
  return response.data;
};

export const getAnalytics = async (companyId) => {
  const response = await api.get(`/analytics/${companyId}`);
  return response.data;
};

export const updateSettings = async (settingsData) => {
  const response = await api.put('/auth/me/settings', settingsData);
  return response.data;
};

export const updatePassword = async (passwordData) => {
  const response = await api.put('/auth/me/password', passwordData);
  return response.data;
};

export const getNotifications = async () => {
  const response = await api.get('/notifications');
  return response.data;
};

export const markNotificationRead = async (id) => {
  const response = await api.put(`/notifications/${id}/read`);
  return response.data;
};

export const markAllNotificationsRead = async () => {
  const response = await api.put('/notifications/read-all');
  return response.data;
};

export const updateCompanyInstructions = async (companyId, instructions) => {
  const response = await api.put(`/companies/${companyId}/instructions`, { instructions });
  return response.data;
};

export const exportLeadsCsv = async (companyId) => {
  const response = await api.get(`/customers/${companyId}/export`, { responseType: 'blob' });
  return response.data;
};

export const addCustomer = async (customerData) => {
  const response = await api.post('/customers', customerData);
  return response.data;
};

export const bulkAddCustomers = async (companyId, customers) => {
  const response = await api.post('/customers/bulk', { company_id: companyId, customers });
  return response.data;
};

export const updateCustomerStatus = async (customerId, status, notes = null) => {
  const response = await api.patch(`/customers/${customerId}/status`, { status, notes });
  return response.data;
};

export const deleteCustomer = async (customerId) => {
  const response = await api.delete(`/customers/${customerId}`);
  return response.data;
};

export const reEvaluateCallLog = async (logId) => {
  const response = await api.post(`/call-logs/${logId}/re-evaluate`);
  return response.data;
};

export const simulateEvaluation = async (payload) => {
  const response = await api.post('/agent/simulate', payload);
  return response.data;
};

export const getWebCallStatus = async () => {
  const response = await api.get('/web-calls/status');
  return response.data;
};

export const startWebCall = async (payload) => {
  const response = await api.post('/web-calls/start', payload, { timeout: 45000 });
  return response.data;
};

export const sendWebCallTurn = async (payload) => {
  const response = await api.post('/web-calls/turn', payload, { timeout: 60000 });
  return response.data;
};

export const completeWebCall = async (payload) => {
  const response = await api.post('/web-calls/complete', payload, { timeout: 60000 });
  return response.data;
};

export default api;
