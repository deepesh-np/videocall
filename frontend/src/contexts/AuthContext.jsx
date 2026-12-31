/** @format */

import React, { createContext, useCallback, useMemo, useRef, useState } from 'react';
import axios from 'axios';

// eslint-disable-next-line react-refresh/only-export-components
export const AuthContext = createContext({});

const api = axios.create({
  baseURL: '/api/v1/users',
  headers: {
    'Content-Type': 'application/json',
  },
});

export const AuthProvider = ({ children }) => {
  // Hold bearer token strictly in JS memory rather than browser storage
  const tokenRef = useRef(null);
  const [user, setUser] = useState(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  const authHeaders = useCallback(() => {
    return tokenRef.current
      ? { Authorization: `Bearer ${tokenRef.current}` }
      : {};
  }, []);

  const handleRegister = useCallback(async (name, username, password) => {
    const response = await api.post('/register', {
      name,
      username,
      password,
    });
    return response.data?.message || 'Account created. Please sign in.';
  }, []);

  const handleLogin = useCallback(async (username, password) => {
    const response = await api.post('/login', {
      username,
      password,
    });
    const { token, user: loggedInUser } = response.data || {};
    if (!token) {
      throw new Error('Authentication did not return a session token');
    }
    tokenRef.current = token;
    setUser(loggedInUser || { username, name: username });
    setIsAuthenticated(true);
    return loggedInUser;
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      if (tokenRef.current) {
        await api.post('/logout', {}, { headers: authHeaders() });
      }
    } catch {
      // Clear local session even if server session has already expired
    } finally {
      tokenRef.current = null;
      setUser(null);
      setIsAuthenticated(false);
    }
  }, [authHeaders]);

  const getHistoryOfUser = useCallback(async () => {
    if (!tokenRef.current) return [];
    const response = await api.get('/get_all_activity', {
      headers: authHeaders(),
    });
    return Array.isArray(response.data) ? response.data : [];
  }, [authHeaders]);

  const addToUserHistory = useCallback(
    async (meetingCode, title = '') => {
      if (!tokenRef.current) return null;
      const response = await api.post(
        '/add_to_activity',
        { meeting_code: meetingCode, title },
        { headers: authHeaders() }
      );
      return response.data?.meeting || null;
    },
    [authHeaders]
  );

  const value = useMemo(
    () => ({
      user,
      isAuthenticated,
      handleRegister,
      handleLogin,
      handleLogout,
      getHistoryOfUser,
      addToUserHistory,
    }),
    [
      user,
      isAuthenticated,
      handleRegister,
      handleLogin,
      handleLogout,
      getHistoryOfUser,
      addToUserHistory,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
