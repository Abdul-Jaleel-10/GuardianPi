import { useContext } from 'react';
import { ToastCtx } from './toastContext';

export const useToast = () => useContext(ToastCtx);
