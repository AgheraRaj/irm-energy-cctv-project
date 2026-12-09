import { create } from 'zustand';
import { apiService } from '../services/api';

export interface NvrCapacity {
  total: number;
  limit: number;
  remaining: number;
  limitReached: boolean;
  /** True when a valid IRM Energy expansion license is active */
  hasValidLicense: boolean;
  /** Number of valid license files currently installed */
  licenseCount: number;
  /** System Machine Identifier of this server installation */
  machineId?: string;
  /** True when the base 200-NVR limit is reached and no license is active */
  baseLimitReached: boolean;
}

interface NvrCapacityState {
  capacity: NvrCapacity | null;
  isLoading: boolean;
  isError: boolean;
  /** Fetch once on app load, and again after any NVR add / delete */
  fetchCapacity: () => Promise<void>;
}

export const useNvrCapacityStore = create<NvrCapacityState>((set) => ({
  capacity: null,
  isLoading: false,
  isError: false,

  fetchCapacity: async () => {
    set({ isLoading: true, isError: false });
    try {
      const response = await apiService.nvrs.count();
      const data = response.data;
      if ('error' in data) {
        // Backend reports the cap without counts when the limit is reached
        set({
          capacity: {
            total: 0,
            limit: 0,
            remaining: 0,
            limitReached: true,
            hasValidLicense: false,
            licenseCount: 0,
            baseLimitReached: true,
          },
          isLoading: false,
        });
      } else {
        set({
          capacity: {
            ...data,
            limitReached: data.remaining <= 0,
            hasValidLicense: data.hasValidLicense ?? false,
            licenseCount: data.licenseCount ?? 0,
            machineId: data.machineId,
            baseLimitReached: data.baseLimitReached ?? false,
          },
          isLoading: false,
        });
      }
    } catch {
      set({ isError: true, isLoading: false });
    }
  },
}));

