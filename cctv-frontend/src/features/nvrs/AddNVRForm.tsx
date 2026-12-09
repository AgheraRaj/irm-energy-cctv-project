import { useState, useEffect } from 'react';
import { useForm, type UseFormReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2, Eye, EyeOff } from 'lucide-react';
import { apiService } from '../../services/api';
import { useNVR, useNvrCapacity } from './useNVRs';
import { useGeographicAreas } from '../geographic-areas/useGeographicAreas';
import { useNvrCapacityStore } from '../../store/useNvrCapacityStore';
import { NvrCapacityBanner } from '../../components/NvrCapacityFooter';
import { nvrSchema, type NVRFormData } from '../../schemas/nvr.schema';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '../../components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';

// ── Typed form hook ────────────────────────────────────────────────────────────
// Locks all three generic params (TFieldValues, TContext, TTransformedValues)
// so `form.control` resolves to Control<NVRFormData, any, NVRFormData>.
// The explicit return type hides the zodResolver cast from consumers, so every
// FormField usage in this file gets the same resolved type without a generic leak.
function useNVRForm(): UseFormReturn<NVRFormData> {
  return useForm<NVRFormData, any, NVRFormData>({
    resolver: zodResolver(nvrSchema) as any,
    defaultValues: {
      name: '',
      ip: '',
      type: 'HIFOCUS',
      rtspPort: undefined,
      httpPort: undefined,
      username: 'admin',
      password: '',
      stationName: '',
      stationCity: '',
    },
  });
}


export function AddNVRForm() {
  const navigate = useNavigate();
  const { nvrId } = useParams<{ nvrId: string }>();
  const isEdit = !!nvrId;
  const queryClient = useQueryClient();

  const { data: existing } = useNVR(nvrId ?? null);
  const { data: capacity } = useNvrCapacity();
  const { data: geographicAreas = [], isLoading: isLoadingAreas } = useGeographicAreas();
  const isFull = !isEdit && !!capacity?.limitReached;
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const form = useNVRForm();

  useEffect(() => {
    if (existing) {
      form.reset({
        name: existing.name,
        ip: existing.ip,
        type: existing.type,
        rtspPort: existing.rtspPort,
        httpPort: existing.httpPort,
        username: existing.username,
        password: '',
        stationName: existing.station.name,
        stationCity: existing.station.city,
      });
    }
  }, [existing, form]);

  const onSubmit = async (values: NVRFormData) => {
    setIsSubmitting(true);
    try {
      const payload = {
        ...values,
        rtspPort: values.rtspPort === '' ? undefined : values.rtspPort,
        httpPort: values.httpPort === '' ? undefined : values.httpPort,
        password: values.password === '' ? undefined : values.password,
      };

      if (isEdit) {
        await apiService.nvrs.update(nvrId!, payload);
        toast.success('NVR updated');
      } else {
        await apiService.nvrs.create(payload);
        toast.success('NVR added');
      }

      form.reset();

      // Re-fetch global capacity store so remaining/total count updates immediately
      useNvrCapacityStore.getState().fetchCapacity();

      // Refresh inactive queries too, so Stations & NVRs already has the
      // latest data when the user returns there from this page.
      await queryClient.invalidateQueries({ queryKey: ['nvrs'], refetchType: 'all' });
    } catch (err: any) {
      toast.error(err?.response?.data?.message ?? 'Failed to save NVR');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
        <NvrCapacityBanner />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Name</FormLabel>
                <FormControl>
                  <Input placeholder="HQ-NVR-01" {...field} className='bg-canvas border-line focus-visible:ring-brand' />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="ip"
            render={({ field }) => (
              <FormItem>
                <FormLabel>IP Address</FormLabel>
                <FormControl>
                  <Input placeholder="192.168.1.10" {...field} className='bg-canvas border-line focus-visible:ring-brand' />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="type"
            render={({ field }) => (
              <FormItem>
                <FormLabel>NVR Type</FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl>
                    <SelectTrigger className='bg-canvas border-line focus-visible:ring-brand'>
                      <SelectValue placeholder="Select type" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value="HIKVISION" className='focus:bg-brand focus:text-white'>Hikvision</SelectItem>
                    <SelectItem value="HIFOCUS" className='focus:bg-brand focus:text-white'>HiFocus</SelectItem>
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="username"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Username</FormLabel>
                <FormControl>
                  <Input placeholder="admin" {...field} className='bg-canvas border-line focus-visible:ring-brand' />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="rtspPort"
            render={({ field }) => (
              <FormItem>
                <FormLabel>RTSP Port</FormLabel>
                <FormControl>
                  <Input type="number" placeholder="554" {...field} className='bg-canvas border-line focus-visible:ring-brand' />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="httpPort"
            render={({ field }) => (
              <FormItem>
                <FormLabel>HTTP Port</FormLabel>
                <FormControl>
                  <Input type="number" placeholder="80" {...field} className='bg-canvas border-line focus-visible:ring-brand' />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{isEdit ? 'Password (leave blank to keep current)' : 'Password'}</FormLabel>
                <FormControl>
                  <div className="relative">
                    <Input type={showPassword ? 'text' : 'password'} {...field} className='bg-canvas border-line focus-visible:ring-brand' />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-heading"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="stationName"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Station Name</FormLabel>
                <FormControl>
                  <Input placeholder="New Delhi HQ" {...field} className='bg-canvas border-line focus-visible:ring-brand' />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="stationCity"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Geographic Area</FormLabel>
                <Select onValueChange={field.onChange} value={field.value} disabled={isLoadingAreas || geographicAreas.length === 0}>
                  <FormControl>
                    <SelectTrigger className='w-full bg-canvas border-line focus-visible:ring-brand'>
                      <SelectValue placeholder={isLoadingAreas ? 'Loading geographic areas…' : 'Select geographic area'} />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {field.value && !geographicAreas.some((area) => area.name === field.value) && (
                      <SelectItem value={field.value} className='focus:bg-brand focus:text-white'>{field.value}</SelectItem>
                    )}
                    {geographicAreas.map((area) => (
                      <SelectItem key={area.id} value={area.name} className='focus:bg-brand focus:text-white'>
                        {area.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!isLoadingAreas && geographicAreas.length === 0 && (
                  <p className="text-xs text-muted-foreground">Add a geographic area from Administration before creating an NVR.</p>
                )}
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <div className="flex justify-end gap-3 pt-4 border-t border-line">
          <Button type="button" variant="ghost" onClick={() => navigate('/admin')} disabled={isSubmitting} className='text-muted-foreground'>
            Cancel
          </Button>
          <Button type="submit" disabled={isSubmitting || isFull} title={isFull ? 'NVR limit reached' : undefined} className="bg-brand hover:bg-brand/90 px-8">
            {isSubmitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {isEdit ? 'Save Changes' : 'Add NVR'}
          </Button>
        </div>
      </form>
    </Form>
  );
}
