'use client';

import { Loader2, MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { CompanyStatus } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useLogout,
  useSetUserActive,
  useTransferOwnership,
  useUpdateAccess,
} from '@/hooks/queries';
import {
  type AccessValue,
  accessError,
  describeAccess,
  toAccessValue,
} from '@/lib/access';
import { errorMessage } from '@/lib/api';
import type { Member } from '@/lib/types';
import { AccessEditor } from './access-editor';

/**
 * Nobody edits their own access or an owner's; only an owner changes an
 * admin. The backend enforces the same rules; this only hides dead actions.
 */
function editable(member: Member, selfId: string, actorIsOwner: boolean) {
  if (member.userId === selfId) return false;
  if ('tenantRole' in member.access) {
    return member.access.tenantRole === 'admin' && actorIsOwner;
  }
  return true;
}

export function MembersTable({
  members,
  selfId,
  actorIsOwner,
}: {
  members: Member[];
  selfId: string;
  actorIsOwner: boolean;
}) {
  const [editing, setEditing] = useState<Member | null>(null);
  const [transferring, setTransferring] = useState<Member | null>(null);
  const setActive = useSetUserActive();

  const toggle = async (m: Member) => {
    const active = m.status !== 'active';
    try {
      await setActive.mutateAsync({ userId: m.userId, active });
      toast.success(active ? 'Kullanıcı aktifleştirildi' : 'Kullanıcı pasife alındı');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  /** Row menu, shared by the table (md and up) and the cards (phones). */
  const actions = (m: Member) => {
    const canEdit = editable(m, selfId, actorIsOwner);
    const isOwner = 'tenantRole' in m.access && m.access.tenantRole === 'owner';
    // An owner who is not the last active owner may be deactivated (backend decides).
    const canToggle = m.userId !== selfId && (canEdit || (isOwner && actorIsOwner));
    const canTransfer =
      actorIsOwner && !isOwner && m.userId !== selfId && m.status === 'active';
    if (!canEdit && !canToggle && !canTransfer) return null;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-10 shrink-0"
            aria-label={`${m.name} işlemleri`}
            disabled={setActive.isPending}
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canEdit && (
            <DropdownMenuItem onSelect={() => setEditing(m)}>Erişimi düzenle</DropdownMenuItem>
          )}
          {canToggle && (
            <DropdownMenuItem onSelect={() => toggle(m)}>
              {m.status === 'active' ? 'Pasife al' : 'Aktifleştir'}
            </DropdownMenuItem>
          )}
          {canTransfer && (
            <DropdownMenuItem onSelect={() => setTransferring(m)}>
              Sahipliği devret
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  return (
    <>
      <Table className="hidden md:table">
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Ad soyad</TableHead>
            <TableHead>Email</TableHead>
            <TableHead>Erişim</TableHead>
            <TableHead>Durum</TableHead>
            <TableHead className="w-12">
              <span className="sr-only">İşlemler</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((m) => {
            return (
              <TableRow key={m.userId}>
                <TableCell className="pl-4 font-medium">
                  {m.name}
                  {m.userId === selfId && (
                    <span className="ml-2 text-xs text-muted-foreground">(siz)</span>
                  )}
                </TableCell>
                <TableCell>{m.email}</TableCell>
                <TableCell>
                  <ul className="space-y-0.5 text-sm">
                    {describeAccess(m.access).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </TableCell>
                <TableCell>
                  <CompanyStatus active={m.status === 'active'} />
                </TableCell>
                <TableCell>
                  {actions(m)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <ul className="divide-y md:hidden" aria-label="Kullanıcı listesi">
        {members.map((m) => (
          <li key={m.userId} className="flex items-start justify-between gap-3 p-4">
            <div className="min-w-0 space-y-1">
              <p className="font-medium break-words">
                {m.name}
                {m.userId === selfId && (
                  <span className="ml-2 text-xs text-muted-foreground">(siz)</span>
                )}
              </p>
              <p className="text-sm break-all text-muted-foreground">{m.email}</p>
              <ul className="space-y-0.5 text-sm break-words">
                {describeAccess(m.access).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <CompanyStatus active={m.status === 'active'} />
            </div>
            {actions(m)}
          </li>
        ))}
      </ul>
      {editing && (
        <EditAccessDialog
          member={editing}
          canGrantAdmin={actorIsOwner}
          onClose={() => setEditing(null)}
        />
      )}
      {transferring && (
        <TransferOwnershipDialog member={transferring} onClose={() => setTransferring(null)} />
      )}
    </>
  );
}

function EditAccessDialog({
  member,
  canGrantAdmin,
  onClose,
}: {
  member: Member;
  canGrantAdmin: boolean;
  onClose: () => void;
}) {
  const [value, setValue] = useState<AccessValue>(() => toAccessValue(member.access));
  const [error, setError] = useState<string | null>(null);
  const update = useUpdateAccess(member.userId);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const invalid = accessError(value);
    setError(invalid);
    if (invalid) return;
    try {
      await update.mutateAsync(value);
      toast.success('Erişim güncellendi');
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} noValidate className="space-y-4">
          <DialogHeader>
            <DialogTitle>Erişimi düzenle</DialogTitle>
            <DialogDescription>
              {member.name} ({member.email}). Kaydedince eski erişimin tamamı değişir.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <AccessEditor
            idPrefix={`edit-${member.userId}`}
            value={value}
            onChange={setValue}
            canGrantAdmin={canGrantAdmin}
          />
          <DialogFooter>
            <Button type="submit" variant="brand" disabled={update.isPending}>
              {update.isPending && <Loader2 className="size-4 animate-spin" />}
              Kaydet
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TransferOwnershipDialog({ member, onClose }: { member: Member; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const transfer = useTransferOwnership(member.userId);
  const logout = useLogout();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await transfer.mutateAsync({ password, ...(code.trim() && { code: code.trim() }) });
      toast.success('Sahiplik devredildi. Yeniden giriş yapın.');
      logout.mutate();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Sahipliği devret</DialogTitle>
            <DialogDescription>
              {member.name} ({member.email}) mağazanın sahibi olur, siz Admin olursunuz. İkinizin
              de oturumu kapanır. Geri almak için yeni sahibin size devretmesi gerekir.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="transfer-password">Parolanız</Label>
            <Input
              id="transfer-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="transfer-code">İki adımlı doğrulama kodu (açıksa)</Label>
            <Input
              id="transfer-code"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="submit" variant="destructive" disabled={!password || transfer.isPending}>
              {transfer.isPending && <Loader2 className="size-4 animate-spin" />}
              Devret
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
