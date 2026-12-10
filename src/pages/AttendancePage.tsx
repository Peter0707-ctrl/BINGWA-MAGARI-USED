import { useState } from 'react';
import { Compass, LogOut, Monitor, ShieldCheck } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import { useLocalTodayIso } from '../hooks/useLocalTodayIso';
import { isPastAbsenceCutoffEat, isWeekendDateIso } from '../utils/formatters';
import {
  calculateDistanceMeters,
  evaluateYardBounds,
  requestCurrentCoordinates,
} from '../utils/geofence';

export function AttendancePage() {
  const {
    currentUser,
    currentRole,
    offices,
    staff,
    roles,
    attendance,
    recordCheckIn,
    recordCheckOut,
    hasPermission,
  } = useApp();
  const { notify } = useNotifications();

  const [checkingGps, setCheckingGps] = useState(false);

  const isBoss = currentRole?.id === 'role-boss';

  const today = useLocalTodayIso();
  const [selectedDate, setSelectedDate] = useState(today);
  const effectiveDate = selectedDate || today;
  const isTodayWeekend = isWeekendDateIso(today);
  const isSelectedWeekend = isWeekendDateIso(effectiveDate);
  const isPastDate = effectiveDate < today;
  const isAbsentMarkedForDate =
    !isSelectedWeekend && (isPastDate || (effectiveDate === today && isPastAbsenceCutoffEat(19, 0)));

  const myTodayRecord = attendance.find(
    (a) => a.staffId === currentUser?.id && a.date === today
  );

  const selectedDateRecords = attendance.filter((a) => a.date === effectiveDate);
  const activeStaff = staff.filter((s) => s.status === 'Active' && s.roleId !== 'role-boss');

  const registerStats = activeStaff.reduce(
    (acc, member) => {
      const rec = selectedDateRecords.find((r) => r.staffId === member.id);
      if (rec) acc.present += 1;
      else if (member.leaveStatus) acc.onLeave += 1;
      else if (isSelectedWeekend) acc.weekendOptional += 1;
      else if (isAbsentMarkedForDate) acc.absent += 1;
      else acc.pending += 1;
      return acc;
    },
    { present: 0, absent: 0, pending: 0, onLeave: 0, weekendOptional: 0 }
  );

  const findNearestOffice = (lat: number, lng: number) => {
    let bestOffice = offices[0];
    let bestDistance = Infinity;
    for (const office of offices) {
      const dist = calculateDistanceMeters(lat, lng, office.lat, office.lng);
      if (dist < bestDistance) {
        bestDistance = dist;
        bestOffice = office;
      }
    }
    return { office: bestOffice, distanceMeters: bestDistance };
  };

  const handleAutomaticSignIn = async () => {
    if (offices.length === 0) return;
    setCheckingGps(true);

    try {
      const coords = await requestCurrentCoordinates();
      const { office, distanceMeters } = findNearestOffice(coords.lat, coords.lng);
      if (!office) return;

      const bounds = evaluateYardBounds(
        coords.lat,
        coords.lng,
        office.lat,
        office.lng,
        office.radiusMeters
      );
      if (!bounds.inside) {
        notify({
          title: 'Outside Yard Boundary',
          message: `You are ${bounds.distanceMeters}m away from ${office.name} (${bounds.limitMeters}m boundary). Please sign in at the yard.`,
          tone: 'danger',
        });
        return;
      }

      await recordCheckIn({
        officeId: office.id,
        distanceMeters,
        lat: coords.lat,
        lng: coords.lng,
        accuracyMeters: coords.accuracyMeters,
        verificationMethod: 'GPS Geofence',
      });
    } catch (err) {
      const friendly =
        err instanceof Error
          ? err.message
          : 'Location access is required to verify your office check-in.';
      notify({
        title: 'Location Check Paused',
        message: friendly,
        tone: 'warning',
      });
    } finally {
      setCheckingGps(false);
    }
  };

  const handleAuthorizedPcSignIn = async () => {
    const targetOffice =
      offices.find((o) => o.id === currentUser?.officeId) || offices[0];
    if (!targetOffice) return;
    if (!targetOffice.allowAuthorizedPcTerminal) {
      notify({
        title: 'PC Terminal Disabled',
        message: 'Director has restricted check-in to mobile GPS for this office.',
        tone: 'warning',
      });
      return;
    }
    await recordCheckIn({
      officeId: targetOffice.id,
      distanceMeters: 4,
      verificationMethod: 'Authorized Office PC',
    });
  };

  const defaultOffice =
    offices.find((o) => o.id === currentUser?.officeId) || offices[0];

  return (
    <div className="space-y-6">
      {/* Mandatory Morning Check-In Notice on Weekdays (Optional on Weekends) */}
      {!isBoss && !myTodayRecord?.checkInTime && !isTodayWeekend && (
        <div className="rounded-2xl bg-[#FFFBEB] border-2 border-[#F59E0B] p-4 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold text-[#92400E]">
              Morning Attendance Required Before Starting Work
            </p>
            <p className="text-xs text-[#B45309] mt-0.5">
              Please tap <strong>Sign In Now</strong> below upon arrival at Bingwa Magari Used. Your workspace menus (Pipeline, Sales, Reports, etc.) will unlock automatically as soon as your morning attendance is recorded for today ({today}). Staff who do not mark Present by evening (7:00 PM) are automatically marked <strong>Absent (Hayupo)</strong>.
            </p>
          </div>
        </div>
      )}
      {!isBoss && !myTodayRecord?.checkInTime && isTodayWeekend && (
        <div className="rounded-2xl bg-[#F0FDF4] border border-[#BBF7D0] p-4 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[#15803D] shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold text-[#14532D]">
              Weekend Shift (Attendance Optional)
            </p>
            <p className="text-xs text-[#166534] mt-0.5">
              Weekend attendance is not mandatory today ({today}). If you are working at the yard today, you can still tap <strong>Sign In Now</strong> below to log your weekend shift.
            </p>
          </div>
        </div>
      )}

      {/* Top: Clean Automatic Sign-In Card (Staff only — Boss monitors staff attendance below) */}
      {!isBoss && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-[#0F172A]">
              Office Attendance Check-In
            </h1>
            <p className="text-xs text-[#475569] mt-1">
              Tap Sign In upon arrival — the system automatically verifies your office location.
            </p>
          </div>
          <StatusBadge variant="green">Location Verified</StatusBadge>
        </div>

        {myTodayRecord && (
          <div className="rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[#14532D]">
                Signed In Today at {myTodayRecord.checkInTime}
              </p>
              <p className="text-[11px] text-[#166534] mt-0.5">
                {offices.find((o) => o.id === myTodayRecord.officeId)?.name || 'Office'}
                {myTodayRecord.checkOutTime
                  ? ` • Signed out at ${myTodayRecord.checkOutTime}`
                  : ''}
              </p>
            </div>
            {!myTodayRecord.checkOutTime && (
              <button
                type="button"
                onClick={() => void recordCheckOut()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#86EFAC] hover:bg-[#DCFCE7] text-[#14532D] text-xs font-semibold cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out Shift
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={checkingGps}
            onClick={handleAutomaticSignIn}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-60 text-[#052E16] text-sm font-semibold cursor-pointer transition-colors"
          >
            <Compass className="w-4 h-4" />
            {checkingGps ? 'Detecting Office Location...' : 'Sign In Now'}
          </button>

          {defaultOffice?.allowAuthorizedPcTerminal && (
            <button
              type="button"
              onClick={() => void handleAuthorizedPcSignIn()}
              className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#0F172A] text-xs font-semibold cursor-pointer transition-colors"
            >
              <Monitor className="w-4 h-4 text-[#16A34A]" />
              Office PC Sign In
            </button>
          )}
        </div>
      </div>
      )}

      {/* Bottom: Attendance Records Stacked Below */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6">
        {hasPermission('view_all_staff_reports') ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">
                  {effectiveDate === today ? "Today's Attendance Register" : `Attendance Register (${effectiveDate})`}
                </h2>
                <p className="text-xs text-[#64748B]">
                  {isSelectedWeekend
                    ? `Weekend (${effectiveDate}) — Optional attendance (staff who came in are marked Present)`
                    : isAbsentMarkedForDate
                      ? `Weekday (${effectiveDate}) — Staff without check-in are automatically marked Absent (Hayupo)`
                      : `Weekday (${effectiveDate}) — Check-in open until evening (auto-marks Absent at 7:00 PM EAT if not Present)`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={effectiveDate}
                  max={today}
                  onChange={(e) => setSelectedDate(e.target.value || today)}
                  className="px-2.5 py-1.5 rounded-xl border border-[#CBD5E1] text-xs font-medium text-[#0F172A] bg-white focus:border-[#22C55E] focus:outline-none"
                />
                <ShieldCheck className="w-5 h-5 text-[#16A34A]" />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-4">
              <div className="rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[#166534]">Present</p>
                <p className="text-lg font-bold text-[#14532D] tabular-nums">{registerStats.present}</p>
              </div>
              <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[#991B1B]">Absent (Hayupo)</p>
                <p className="text-lg font-bold text-[#991B1B] tabular-nums">{registerStats.absent}</p>
              </div>
              <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[#92400E]">
                  {isSelectedWeekend ? 'Weekend Optional' : 'Pending Check-In'}
                </p>
                <p className="text-lg font-bold text-[#92400E] tabular-nums">
                  {isSelectedWeekend ? registerStats.weekendOptional : registerStats.pending}
                </p>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[#475569]">On Leave / Off</p>
                <p className="text-lg font-bold text-[#0F172A] tabular-nums">{registerStats.onLeave}</p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase">
                    <th className="py-2.5 pr-3">Employee</th>
                    <th className="py-2.5 pr-3">Office</th>
                    <th className="py-2.5 pr-3">Time</th>
                    <th className="py-2.5 pr-3">Distance</th>
                    <th className="py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-xs">
                  {activeStaff.map((member) => {
                    const role = roles.find((r) => r.id === member.roleId);
                    const rec = selectedDateRecords.find((r) => r.staffId === member.id);
                    const office = offices.find(
                      (o) => o.id === (rec?.officeId || member.officeId)
                    );
                    return (
                      <tr key={member.id}>
                        <td className="py-3 pr-3">
                          <p className="font-semibold text-[#0F172A]">{member.fullName}</p>
                          <p className="text-[11px] text-[#64748B]">{role?.department}</p>
                        </td>
                        <td className="py-3 pr-3 text-[#475569]">
                          {office?.name || 'Magomeni Main'}
                        </td>
                        <td className="py-3 pr-3 tabular-nums text-[#0F172A]">
                          {rec ? (
                            <span>
                              {rec.checkInTime}
                              {rec.checkOutTime ? ` – ${rec.checkOutTime}` : ''}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-3 pr-3 tabular-nums text-[#475569]">
                          {rec ? `${rec.distanceMeters}m` : '—'}
                        </td>
                        <td className="py-3">
                          {rec ? (
                            <StatusBadge variant={rec.status === 'Late' ? 'amber' : 'green'}>
                              {isSelectedWeekend ? 'Present (Weekend)' : rec.status}
                            </StatusBadge>
                          ) : member.leaveStatus ? (
                            <StatusBadge variant="amber">{member.leaveStatus}</StatusBadge>
                          ) : isSelectedWeekend ? (
                            <StatusBadge variant="neutral">Weekend (Optional)</StatusBadge>
                          ) : isAbsentMarkedForDate ? (
                            <StatusBadge variant="red">Absent (Hayupo)</StatusBadge>
                          ) : (
                            <StatusBadge variant="amber">Pending Check-In</StatusBadge>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">
                  My Attendance Records
                </h2>
                <p className="text-xs text-[#64748B]">
                  Your personal office check-in history
                </p>
              </div>
              <ShieldCheck className="w-5 h-5 text-[#16A34A]" />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase">
                    <th className="py-2.5 pr-3">Date</th>
                    <th className="py-2.5 pr-3">Office</th>
                    <th className="py-2.5 pr-3">Time</th>
                    <th className="py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-xs">
                  {attendance
                    .filter((a) => a.staffId === currentUser?.id)
                    .slice(0, 12)
                    .map((rec) => {
                      const office = offices.find((o) => o.id === rec.officeId);
                      return (
                        <tr key={rec.id}>
                          <td className="py-3 pr-3 font-semibold tabular-nums text-[#0F172A]">
                            {rec.date}
                          </td>
                          <td className="py-3 pr-3 text-[#475569]">
                            {office?.name || 'Magomeni Main'}
                          </td>
                          <td className="py-3 pr-3 tabular-nums text-[#0F172A]">
                            {rec.checkInTime}
                            {rec.checkOutTime ? ` – ${rec.checkOutTime}` : ''}
                          </td>
                          <td className="py-3">
                            <StatusBadge variant={rec.status === 'Late' ? 'amber' : 'green'}>
                              {rec.status}
                            </StatusBadge>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
