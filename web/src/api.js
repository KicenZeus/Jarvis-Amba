/**
 * Jarvis API Client
 * Berkomunikasi dengan Railway Express 5 Gateway (/api/v1/*)
 * Seluruh mutasi & analitik melewati endpoint terproteksi ini.
 */

const BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api/v1';

let authToken = localStorage.getItem('jarvis_auth_token') || null;

export function setApiAuthToken(token) {
  authToken = token;
  if (token) {
    localStorage.setItem('jarvis_auth_token', token);
  } else {
    localStorage.removeItem('jarvis_auth_token');
  }
}

export function getApiAuthToken() {
  return authToken;
}

async function request(endpoint, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  const response = await fetch(`${BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });

  const json = await response.json().catch(() => ({}));

  if (!response.ok || json.success === false) {
    const errorMsg = json.error?.message || json.message || `HTTP ${response.status}`;
    const err = new Error(errorMsg);
    err.status = response.status;
    err.code = json.error?.code || 'ERROR';
    err.details = json.error?.details || [];
    throw err;
  }

  return json.data;
}

export const api = {
  // Auth & Profile
  getMe: () => request('/auth/me'),
  getLinkedChannels: () => request('/auth/linked-channels'),
  generateInboundLinkCode: (channel_type = 'WHATSAPP') =>
    request('/auth/link-code', {
      method: 'POST',
      body: JSON.stringify({ channel_type }),
    }),
  getWhatsAppLinkCode: () => request('/auth/link-code/whatsapp', { method: 'POST' }),
  requestOutboundLinkOtp: (channel_type, external_id) =>
    request('/auth/link/request', {
      method: 'POST',
      body: JSON.stringify({ channel_type, external_id }),
    }),
  verifyOutboundLinkOtp: (code) =>
    request('/auth/link/verify', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  unlinkChannel: (channelType, externalId = null) =>
    request(
      `/auth/linked-channels/${encodeURIComponent(channelType)}${
        externalId ? `?external_id=${encodeURIComponent(externalId)}` : ''
      }`,
      { method: 'DELETE' }
    ),
  getProfile: () => request('/profile'),

  // Dashboard
  getDashboardSummary: () => request('/dashboard/summary'),
  getDashboardAnalytics: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/dashboard/analytics${qs ? `?${qs}` : ''}`);
  },

  // Tasks
  getTasks: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/tasks${qs ? `?${qs}` : ''}`);
  },
  createTask: (data) => request('/tasks', { method: 'POST', body: JSON.stringify(data) }),
  updateTask: (id, data) => request(`/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTask: (id) => request(`/tasks/${id}`, { method: 'DELETE' }),

  // Schedules
  getSchedules: () => request('/schedules'),
  createSchedule: (data) => request('/schedules', { method: 'POST', body: JSON.stringify(data) }),
  deleteSchedule: (id) => request(`/schedules/${id}`, { method: 'DELETE' }),

  // Reminders
  getReminders: () => request('/reminders'),
  createReminder: (data) => request('/reminders', { method: 'POST', body: JSON.stringify(data) }),
  snoozeReminder: (id, minutes = 10) => request(`/reminders/${id}/snooze`, { method: 'POST', body: JSON.stringify({ minutes }) }),
  dismissReminder: (id) => request(`/reminders/${id}/dismiss`, { method: 'POST' }),
  deleteReminder: (id) => request(`/reminders/${id}`, { method: 'DELETE' }),

  // Finance
  getFinanceTransactions: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/finance/transactions${qs ? `?${qs}` : ''}`);
  },
  createFinanceTransaction: (data) => request('/finance/transactions', { method: 'POST', body: JSON.stringify(data) }),
  getFinanceSummary: () => request('/finance/summary'),
  getFinanceEvents: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/finance/events${qs ? `?${qs}` : ''}`);
  },
  getFinanceSources: () => request('/finance/sources'),
  addFinanceSource: (data) => request('/finance/sources', { method: 'POST', body: JSON.stringify(data) }),
  updateFinanceSource: (id, data) => request(`/finance/sources/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),

  // Devices & Presence (Phase 9 - PRD Sec 65 - 68)
  getDevices: () => request('/devices'),
  registerDevice: (data) => request('/devices/register', { method: 'POST', body: JSON.stringify(data) }),
  revokeDevice: (id) => request(`/devices/${id}/revoke`, { method: 'POST' }),
  revokeOtherDevices: () => request('/devices/revoke-others', { method: 'POST' }),
  sendHeartbeat: (data) => request('/devices/heartbeat', { method: 'POST', body: JSON.stringify(data) }),
  getPresence: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/devices/presence${qs ? `?${qs}` : ''}`);
  },
  sendOffline: (data) => request('/devices/offline', { method: 'POST', body: JSON.stringify(data) }),

  // Notifications
  getNotificationPreferences: () => request('/notifications/preferences'),
  updateQuietHours: (data) => request('/notifications/preferences', { method: 'PATCH', body: JSON.stringify(data) }),
  setNotificationPreference: (data) => request('/notifications/preferences', { method: 'PUT', body: JSON.stringify(data) }),
  getNotificationHistory: (limit = 20) => request(`/notifications/history?limit=${limit}`),

  // Personality & Preference Center (PRD V3 Phase 8 Sec 59 - 64)
  getPreferences: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/personality${qs ? `?${qs}` : ''}`);
  },
  updateGlobalPreferences: (data) => request('/personality/global', { method: 'PUT', body: JSON.stringify(data) }),
  updateChannelPreferences: (channel, data) => request(`/personality/channels/${channel}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteChannelPreferences: (channel) => request(`/personality/channels/${channel}`, { method: 'DELETE' }),

  // Approval Center (PRD V3 Phase 11 Sec 74 - 79)
  getApprovals: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/approvals${qs ? `?${qs}` : ''}`);
  },
  getApprovalHistory: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/approvals/history${qs ? `?${qs}` : ''}`);
  },
  actionApproval: (id, action, reason = null) => request(`/approvals/${id}/action`, {
    method: 'POST',
    body: JSON.stringify({ action, reason }),
  }),

  // Offline Sync & Recovery (PRD V3 Phase 12 Sec 80 - 84)
  syncOfflineOperations: (operations) => request('/sync', {
    method: 'POST',
    body: JSON.stringify({ operations }),
  }),

  // Chatbot Multi-Room & Token Quota
  getChatQuota: () => request('/conversations/quota'),
  getChatRooms: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/conversations/rooms${qs ? `?${qs}` : ''}`);
  },
  createChatRoom: (data = {}) => request('/conversations/rooms', {
    method: 'POST',
    body: JSON.stringify(data),
  }),
  updateChatRoom: (roomId, data) => request(`/conversations/rooms/${roomId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),
  deleteChatRoom: (roomId) => request(`/conversations/rooms/${roomId}`, {
    method: 'DELETE',
  }),
  getRoomMessages: (roomId, limit = 100) => request(`/conversations/rooms/${roomId}/messages?limit=${limit}`),
  sendChatMessage: (payload) => request('/conversations/chat', {
    method: 'POST',
    body: JSON.stringify(payload),
  }),

  // Workspace Files & Data Science Artifacts
  getWorkspaceStatus: () => request('/workspace/status'),
  listWorkspaceFiles: (roomId = null) =>
    request(`/workspace/files${roomId ? `?room_id=${encodeURIComponent(roomId)}` : ''}`),
  uploadWorkspaceFile: async (file, roomId = null) => {
    const formData = new FormData();
    formData.append('file', file);
    if (roomId) formData.append('room_id', roomId);
    const headers = {};
    if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
    const response = await fetch(`${BASE_URL}/workspace/upload`, {
      method: 'POST',
      headers,
      body: formData,
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok || json.success === false) {
      throw new Error(json.error?.message || json.message || `Upload failed (HTTP ${response.status})`);
    }
    return json.data !== undefined ? json.data : json;
  },
  fetchWorkspaceFileBlob: async (fileId, inline = false) => {
    const headers = {};
    if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
    const response = await fetch(
      `${BASE_URL}/workspace/files/${encodeURIComponent(fileId)}/download${inline ? '?inline=1' : ''}`,
      { method: 'GET', headers }
    );
    if (!response.ok) {
      throw new Error(`Gagal mengunduh file (HTTP ${response.status})`);
    }
    return response.blob();
  },
  deleteWorkspaceFile: (fileId) =>
    request(`/workspace/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' }),

  // Admin / Owner Quota Control
  getAdminQuotas: () => request('/conversations/admin/quotas'),
  updateUserQuota: (userId, data) => request(`/conversations/admin/quotas/${userId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),
  resetUserQuotaToday: (userId) => request(`/conversations/admin/quotas/${userId}/reset`, {
    method: 'POST',
  }),

  // System
  getSystemHealth: () => request('/system/health'),
  getSystemVersion: () => request('/system/version'),
};

