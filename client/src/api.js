import axios from 'axios';

const api = axios.create({ baseURL: '/api/v1', withCredentials: true, headers: { 'X-Requested-With': 'XMLHttpRequest' } });
let refreshing = null;

// Transparent session refresh: one refresh call shared by all failed requests
api.interceptors.response.use((r) => r, async (err) => {
  const { config, response } = err;
  if (response?.status === 401 && config && !config._retry && !config.url.startsWith('/auth/')) {
    config._retry = true;
    refreshing = refreshing || api.post('/auth/refresh').finally(() => { refreshing = null; });
    try { await refreshing; return api(config); } catch { window.dispatchEvent(new Event('auth:expired')); }
  }
  return Promise.reject(err);
});

export const errMsg = (e) => e?.response?.data?.message || e?.message || 'Something went wrong';
export default api;
