// Browser-only primitives: what loads a module Node cannot (sonner injects
// its CSS on import). The index stays Node-safe.
export { customToast, dismissToast, Toaster } from './sonner';
