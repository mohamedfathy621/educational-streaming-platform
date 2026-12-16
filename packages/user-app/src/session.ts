import * as SecureStore from 'expo-secure-store';

/** The saved login. The code is kept because logging out has to send it to the server. */
export interface Session {
  email: string;
  code: string;
}

const KEY = 'session';

export async function loadSession(): Promise<Session | null> {
  try {
    const saved = await SecureStore.getItemAsync(KEY);
    return saved ? (JSON.parse(saved) as Session) : null;
  } catch {
    return null; // Unreadable data: the user can simply log in again.
  }
}

export const saveSession = (session: Session) =>
  SecureStore.setItemAsync(KEY, JSON.stringify(session));

export const clearSession = () => SecureStore.deleteItemAsync(KEY);
