import { useQuery } from '@tanstack/react-query';
import { apiService } from '../../services/api';
import type { GeographicArea } from '../../types/geographicArea';

export const geographicAreasQueryKey = ['geographic-areas'] as const;

export function useGeographicAreas() {
  return useQuery({
    queryKey: geographicAreasQueryKey,
    queryFn: async (): Promise<GeographicArea[]> => {
      const response = await apiService.geographicAreas.list();
      return response.data;
    },
  });
}
