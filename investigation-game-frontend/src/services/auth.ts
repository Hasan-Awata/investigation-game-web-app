import { type Result } from '../utils/Result';
import type { User } from '../types';
import { request, getToken, handleUnauthorized } from './request';

const AUTH_TOKEN_KEY = 'auth_token';

interface AuthResponse {
  message: string;
  user: User;
  token: string;
}

export { getToken };

export const login = async (email: string, password: string): Promise<Result<AuthResponse>> => {
  const result = await request<AuthResponse>('/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  }, { public: true });
  
  if (result.isSuccess) {
    localStorage.setItem(AUTH_TOKEN_KEY, result.value.token);
  }
  return result;
};

export const register = async (username: string, name: string, email: string, password: string): Promise<Result<AuthResponse>> => {
  const result = await request<AuthResponse>('/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, name, email, password }),
  }, { public: true });
  
  if (result.isSuccess) {
    localStorage.setItem(AUTH_TOKEN_KEY, result.value.token);
  }
  return result;
};

export const logout = async () => {
  const token = getToken();
  const result = await request<{ message: string }>('/logout', { method: 'POST' });
  if (result.isSuccess || result.status === 401) handleUnauthorized(token);
  return result;
};
