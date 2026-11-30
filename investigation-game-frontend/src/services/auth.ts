import { type Result } from '../utils/Result';
import { request, getToken, handleUnauthorized, setToken } from './request';
import { authResponse, messageResponse } from './accountContract';

type AuthResponse = ReturnType<typeof authResponse>;

export { getToken };

export const login = async (email: string, password: string): Promise<Result<AuthResponse>> => {
  const result = await request('/login', authResponse, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  }, { public: true });
  
  if (result.isSuccess) {
    setToken(result.value.token);
  }
  return result;
};

export const register = async (username: string, name: string, email: string, password: string): Promise<Result<AuthResponse>> => {
  const result = await request('/register', authResponse, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, name, email, password }),
  }, { public: true });
  
  if (result.isSuccess) {
    setToken(result.value.token);
  }
  return result;
};

export const logout = async () => {
  const token = getToken();
  const result = await request('/logout', messageResponse, { method: 'POST' });
  if (result.isSuccess || result.status === 401) handleUnauthorized(token);
  return result;
};
