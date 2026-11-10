import { createContext } from 'react';

// Lets the parent pager reveal its bar as the native stack begins returning.
export const WordGameReturningContext = createContext<(returning: boolean) => void>(() => {});
