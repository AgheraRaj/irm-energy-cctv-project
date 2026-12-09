import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';

import { useSessionStore } from '../../store/useSessionStore';
import { assignableRolesFor } from '../../lib/roles';
import { useUser, useCreateUser, useUpdateUser } from './useUsers';
import {
  createUserSchema,
  updateUserSchema,
  type CreateUserFormData,
  type UpdateUserFormData,
} from '../../schemas/user.schema';
import type { Role } from '../../types/user';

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

const ROLE_LABELS: Record<Role, string> = {
  SUPER_ADMIN: 'Super Admin',
  ADMIN: 'Admin',
  VIEWER: 'Viewer',
};

// ── Create mode form ───────────────────────────────────────────────────────────
function CreateUserForm({ assignableRoles }: { assignableRoles: Role[] }) {
  const navigate = useNavigate();
  const createUser = useCreateUser();

  const form = useForm<CreateUserFormData>({
    resolver: zodResolver(createUserSchema),
    defaultValues: {
      email: '',
      password: '',
      role: undefined,
    },
  });

  const onSubmit = async (data: CreateUserFormData) => {
    try {
      await createUser.mutateAsync(data);
      toast.success('User created successfully');
      navigate('/admin/users');
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to create user');
    }
  };

  return (
    <Form {...form}>
      {/* "new-password" isn't a real token for a <form>'s own autocomplete
          attribute (it only means something on individual <input>s) — it
          was silently ignored, so the form-level attribute now uses the
          one value browsers actually respect here. */}
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8" autoComplete="off">

        {/* ── Account Details ────────────────────────────────── */}
        <div className="space-y-4">
          <div className="flex items-center gap-3 pb-2 border-b border-line">
            <div className="w-1.5 h-4 bg-brand rounded-sm" />
            <span className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Account Details</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-muted-foreground text-xs uppercase font-bold">Email Address</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      // "none" is not a valid HTML5 autocomplete token (only
                      // "off" is) — browsers were ignoring it and autofilling
                      // a saved email/username here since this looks like a
                      // login form (email input + password input together).
                      autoComplete="off"
                      placeholder="user@example.com"
                      {...field}
                      className="bg-canvas border-line focus-visible:ring-brand"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="role"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-muted-foreground text-xs uppercase font-bold">Role</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger className="bg-canvas border-line text-foreground">
                        <SelectValue placeholder="Select a role" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent className="bg-surface border-line text-foreground">
                      {assignableRoles.map((role) => (
                        <SelectItem key={role} value={role} className="focus:bg-brand focus:text-white">
                          {ROLE_LABELS[role]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </div>

        {/* ── Password ───────────────────────────────────────── */}
        <div className="space-y-4">
          <div className="flex items-center gap-3 pb-2 border-b border-line">
            <div className="w-1.5 h-4 bg-brand rounded-sm" />
            <span className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Password</span>
          </div>
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem className="max-w-sm">
                <FormLabel className="text-muted-foreground text-xs uppercase font-bold">Initial Password</FormLabel>
                <FormControl>
                  <Input
                    type="password"
                    autoComplete="new-password"
                    placeholder="Min 8 chars, upper, lower, number"
                    {...field}
                    className="bg-canvas border-line focus-visible:ring-brand"
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        {/* ── Actions ─────────────────────────────────────────── */}
        <div className="flex justify-end gap-4 pt-4 border-t border-line">
          <Button type="button" variant="ghost" onClick={() => navigate('/admin/users')} className="text-muted-foreground">
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={form.formState.isSubmitting}
            className="bg-brand hover:bg-brand/90 px-8"
          >
            {form.formState.isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Create User'}
          </Button>
        </div>
      </form>
    </Form>
  );
}

// ── Edit mode form ─────────────────────────────────────────────────────────────
function EditUserForm({ userId, assignableRoles }: { userId: string; assignableRoles: Role[] }) {
  const navigate = useNavigate();
  const updateUser = useUpdateUser();

  const { data: existingUser, isLoading: userLoading } = useUser(userId);

  const form = useForm<UpdateUserFormData>({
    resolver: zodResolver(updateUserSchema),
    defaultValues: {
      email: '',
      role: (assignableRoles[0] ?? 'VIEWER') as 'ADMIN' | 'VIEWER',
    },
  });

  useEffect(() => {
    if (existingUser) {
      form.reset({
        email: existingUser.email,
        // If the existing role isn't in assignableRoles (e.g. editing a SUPER_ADMIN),
        // fall back to first assignable role to avoid an invalid state.
        role: (assignableRoles.includes(existingUser.role as any)
          ? existingUser.role
          : assignableRoles[0] ?? 'VIEWER') as 'ADMIN' | 'VIEWER',
      });
    }
  }, [existingUser, form, assignableRoles]);

  const onSubmit = async (data: UpdateUserFormData) => {
    try {
      await updateUser.mutateAsync({ id: userId, data });
      toast.success('User updated successfully');
      navigate('/admin/users');
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to update user');
    }
  };

  if (userLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
        <Loader2 className="w-8 h-8 animate-spin mb-4 text-brand" />
        <p className="text-xs uppercase tracking-widest font-bold">Loading User Details</p>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8">

        {/* ── Account Details ────────────────────────────────── */}
        <div className="space-y-4">
          <div className="flex items-center gap-3 pb-2 border-b border-line">
            <div className="w-1.5 h-4 bg-brand rounded-sm" />
            <span className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Account Details</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-muted-foreground text-xs uppercase font-bold">Email Address</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      placeholder="user@example.com"
                      {...field}
                      className="bg-canvas border-line focus-visible:ring-brand"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="role"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-muted-foreground text-xs uppercase font-bold">Role</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger className="bg-canvas border-line text-foreground">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent className="bg-surface border-line text-foreground">
                      {assignableRoles.map((role) => (
                        <SelectItem key={role} value={role} className="focus:bg-brand focus:text-white">
                          {ROLE_LABELS[role]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </div>

        {/* ── Actions ─────────────────────────────────────────── */}
        <div className="flex justify-end gap-4 pt-4 border-t border-line">
          <Button type="button" variant="ghost" onClick={() => navigate('/admin/users')} className="text-muted-foreground">
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={form.formState.isSubmitting}
            className="bg-brand hover:bg-brand/90 px-8"
          >
            {form.formState.isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Update User'}
          </Button>
        </div>
      </form>
    </Form>
  );
}

// ── Exported component — decides create vs edit based on route params ──────────
export const AddUserForm = () => {
  const { userId } = useParams<{ userId: string }>();
  const isEdit = !!userId;
  const { user: currentUser } = useSessionStore();

  const assignableRoles = assignableRolesFor(currentUser?.role);

  if (isEdit) {
    return <EditUserForm userId={userId} assignableRoles={assignableRoles} />;
  }
  return <CreateUserForm assignableRoles={assignableRoles} />;
};