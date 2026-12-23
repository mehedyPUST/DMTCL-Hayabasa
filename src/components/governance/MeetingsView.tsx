'use client';

import { useCallback, useEffect, useState } from 'react';
import type { CoopMeeting, PublicUser, UserRole } from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { CommunityMeetingsPanel } from './CommunityMeetingsPanel.tsx';

interface DirectoryMember {
  id: string;
  name: string;
  role: UserRole;
  memberCode: string;
  photoUrl?: string;
}

interface MeetingsViewProps {
  user: PublicUser;
  isShuraMember?: boolean;
  isAccountsMember?: boolean;
  meetings?: CoopMeeting[];
  loading?: boolean;
  error?: string | null;
  onRefreshMeetings?: () => void;
  onViewMemberProfile?: (memberId: string) => void;
}

export function MeetingsView({
  user,
  isShuraMember = false,
  isAccountsMember = false,
  meetings,
  loading,
  error,
  onRefreshMeetings,
  onViewMemberProfile,
}: MeetingsViewProps) {
  const [directory, setDirectory] = useState<DirectoryMember[]>([]);

  const loadDirectory = useCallback(async () => {
    try {
      const res = await api.getActiveMembers();
      setDirectory(
        (res.members || [])
          .filter((m) => m.id !== user.id)
          .map((m) => ({
            id: m.id,
            name: m.name,
            role: m.role,
            memberCode: m.memberCode,
            photoUrl: m.photoUrl,
          }))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
    } catch {
      // Directory lookup is optional when viewing scheduled meetings
    }
  }, [user.id]);

  useEffect(() => {
    void loadDirectory();
    const handleGlobalRefresh = () => {
      void loadDirectory();
    };
    window.addEventListener('amanah:refresh', handleGlobalRefresh);
    return () => {
      window.removeEventListener('amanah:refresh', handleGlobalRefresh);
    };
  }, [loadDirectory]);

  return (
    <div className="space-y-5">
      <div className="amanah-card-teal backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-3.5 sm:p-6 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
        <CommunityMeetingsPanel
          user={user}
          isShuraMember={isShuraMember}
          isAccountsMember={isAccountsMember}
          directory={directory}
          initialMeetings={meetings}
          initialLoading={loading}
          initialError={error}
          onRefreshMeetings={onRefreshMeetings}
          onViewMemberProfile={onViewMemberProfile}
        />
      </div>
    </div>
  );
}
