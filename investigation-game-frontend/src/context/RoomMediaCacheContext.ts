import { createContext } from 'react';
import type { RoomMediaCache } from '@/services/roomMediaCache';

export const RoomMediaCacheContext = createContext<RoomMediaCache | null>(null);
