import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import './i18n';
import './index.css'
import Echo from 'laravel-echo';
import Pusher from 'pusher-js';

// 1. Import your token helper
import { getToken } from '@/services/auth';
import { handleUnauthorized } from '@/services/request';
import { ENV } from '@/config/env';

declare global {
  interface Window {
    Pusher: typeof Pusher;
    Echo: Echo<'reverb' | 'pusher'>;
  }
}

window.Pusher = Pusher;

const isProduction = Boolean(ENV.PUSHER_APP_KEY);
// 2. Define the Laravel backend URL
const backendUrl = ENV.API_BASE_URL;

window.Echo = new Echo(
  isProduction
    ? {
        broadcaster: 'pusher',
        key: ENV.PUSHER_APP_KEY,
        cluster: ENV.PUSHER_APP_CLUSTER,
        forceTLS: true,
        // 3. Explicitly point to the Laravel auth endpoint and attach the token
        authEndpoint: `${backendUrl}/api/broadcasting/auth`,
        authorizer: (channel, options) => {
          return {
            authorize: (socketId, callback) => {
              const token = getToken();
              fetch(options.authEndpoint, {
                method: 'POST',
                headers: {
                  'Accept': 'application/json',
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                  socket_id: socketId,
                  channel_name: channel.name
                })
              })
              .then(response => {
                if (!response.ok) {
                  if (response.status === 401) {
                    handleUnauthorized(token);
                  }
                  throw new Error(`Broadcast Auth Failed with status ${response.status}`);
                }
                return response.json();
              })
              .then(data => callback(null, data)) 
              .catch(error => callback(error as Error, null)); 
            }
          };
        }
      }
    : {
        broadcaster: 'reverb',
        key: ENV.REVERB_APP_KEY,
        wsHost: ENV.REVERB_HOST,
        wsPort: ENV.REVERB_PORT,
        wssPort: ENV.REVERB_PORT,
        forceTLS: ENV.REVERB_SCHEME === 'https',
        enabledTransports: ['ws', 'wss'],
        // 3. Explicitly point to the Laravel auth endpoint and attach the token
        authEndpoint: `${backendUrl}/api/broadcasting/auth`,
        authorizer: (channel, options) => {
          return {
            authorize: (socketId, callback) => {
              const token = getToken();
              fetch(options.authEndpoint, {
                method: 'POST',
                headers: {
                  'Accept': 'application/json',
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                  socket_id: socketId,
                  channel_name: channel.name
                })
              })
              .then(response => {
                if (!response.ok) {
                  if (response.status === 401) {
                    handleUnauthorized(token);
                  }
                  throw new Error(`Broadcast Auth Failed with status ${response.status}`);
                }
                return response.json();
              })
              .then(data => callback(null, data)) 
              .catch(error => callback(error as Error, null)); 
            }
          };
        }
      }
);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
