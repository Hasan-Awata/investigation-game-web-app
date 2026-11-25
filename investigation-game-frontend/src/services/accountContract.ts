import { boolean, date, id, integer, nonempty, object, optional, string, type Decoder } from './decode';
import type { User } from '@/types';

const adminFlag: Decoder<boolean> = value => value === 0 || value === 1 ? value === 1 : boolean(value);

export const account = object({
  id, username: string, name: string, email: string, XP: integer, is_admin: optional(adminFlag),
}) satisfies Decoder<User>;

export const messageResponse = object({ message: string });
export const authResponse = object({ message: string, user: account, token: nonempty });
export const adminGrantResponse = object({ grant: nonempty, expires_at: date });
