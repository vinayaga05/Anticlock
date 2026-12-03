import { createContext } from 'react';

export const ClipUploadSwipeContext = createContext<((blocked: boolean) => void) | null>(null);
