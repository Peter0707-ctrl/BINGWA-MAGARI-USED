import { useState, type FormEvent } from 'react';
import {
  CheckSquare,
  ClipboardCheck,
  Plus,
  Ship,
  Square,
  Wrench,
} from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import type { GarageJobStatus, ImportClearingStage } from '../types/app';
import { addDaysIso, formatTzs, getLocalTodayIso } from '../utils/formatters';

const CLEARING_STAGES: ImportClearingStage[] = [
  'Ordered',
  'Shipped (At Sea)',
  'Dar Port (TPA)',
  'TRA & TBS Clearing',
  'At Yard',
];

const PDI_ITEMS = [
  { key: 'engineOk', label: 'Engine & Oil Check' },
  { key: 'tiresOk', label: 'Tires & Alignment' },
  { key: 'acOk', label: 'AC & Cooling' },
  { key: 'lightsOk', label: 'Lights & Signals' },
  { key: 'batteryOk', label: 'Battery & Alternator' },
  { key: 'spareAndJackOk', label: 'Spare Wheel & Jack' },
] as const;

export function YardOperationsPage() {
  const {
    vehicles,
    offices,
    staff,
    garageJobs,
    addVehicle,
    updateVehicleStatus,
    toggleVehiclePdi,
    updateVehicleImportStage,
    addGarageJob,
    updateGarageJobStatus,
  } = useApp();
  const { notify } = useNotifications();

  const [tab, setTab] = useState<'import' | 'pdi' | 'garage'>('import');

  // New import shipment form
  const [showImportForm, setShowImportForm] = useState(false);
  const [impMakeModel, setImpMakeModel] = useState('');
  const [impYear, setImpYear] = useState(2018);
  const [impChassis, setImpChassis] = useState('');
  const [impColor, setImpColor] = useState('Pearl White');
  const [impOrigin, setImpOrigin] = useState('Yokohama Port, Japan');
  const [impVesselBl, setImpVesselBl] = useState('');
  const [impEta, setImpEta] = useState(() => addDaysIso(getLocalTodayIso(), 14));
  const [impPrice, setImpPrice] = useState(42000000);
  const [impOfficeId, setImpOfficeId] = useState(offices[0]?.id || '');

  // New garage job form
  const [showGarageForm, setShowGarageForm] = useState(false);
  const yardPool = vehicles.filter((v) => v.status !== 'Sold' && v.status !== 'Lipa Polepole');
  const [garVehicleId, setGarVehicleId] = useState(yardPool[0]?.id || '');
  const effectiveGarVehicleId = yardPool.some((v) => v.id === garVehicleId)
    ? garVehicleId
    : yardPool[0]?.id || '';
  const [garName, setGarName] = useState('');
  const [garIssue, setGarIssue] = useState('');
  const [garCost, setGarCost] = useState('');

  const importVehicles = vehicles.filter(
    (v) =>
      Boolean(v.clearingStage) ||
      [
        'Ordering in Progress',
        'In Transit',
        'Arrived',
        'Under Inspection',
        'Ready for Delivery',
      ].includes(v.status)
  );

  const pdiVehicles = vehicles.filter(
    (v) => v.status !== 'Sold' && v.status !== 'Lipa Polepole'
  );

  const handleTrackImport = (e: FormEvent) => {
    e.preventDefault();
    if (!impMakeModel.trim() || !impChassis.trim()) {
      notify({
        title: 'Missing Import Details',
        message: 'Enter vehicle make/model and chassis number.',
        tone: 'warning',
      });
      return;
    }
    const tempPlate = `IMPORT-${Math.floor(100 + Math.random() * 899)}`;
    addVehicle({
      makeModel: impMakeModel,
      year: Number(impYear) || 2018,
      regNumber: tempPlate,
      chassisNo: impChassis,
      color: impColor || 'Silver',
      mileageKm: 55000,
      officeId: impOfficeId || offices[0]?.id || '',
      buyingPriceTzs: Math.round((Number(impPrice) || 40000000) * 0.85),
      sellingPriceTzs: Number(impPrice) || 42000000,
      sourceType: 'Imported (30-45 Days)',
      importOrigin: impOrigin.trim() || 'Japan Port',
      vesselOrBlNo: impVesselBl.trim() || undefined,
      etaDate: impEta || undefined,
      importLeadTimeDays: '30-45 Days',
      clearingStage: 'Ordered',
    });
    setImpMakeModel('');
    setImpChassis('');
    setImpVesselBl('');
    setShowImportForm(false);
    notify({
      title: 'Import Vehicle Registered',
      message: `Added ${impMakeModel} from ${impOrigin} (${impVesselBl || 'BL Pending'}, ETA ${impEta}). Track clearing stages below.`,
      tone: 'success',
    });
  };

  const handleCreateGarageJob = (e: FormEvent) => {
    e.preventDefault();
    const costNum = Number(garCost);
    if (!effectiveGarVehicleId || !garName.trim() || !garIssue.trim() || !costNum || costNum <= 0) {
      notify({
        title: 'Incomplete Garage Request',
        message: 'Select a vehicle, workshop name, work description, and valid TZS cost.',
        tone: 'warning',
      });
      return;
    }
    addGarageJob({
      vehicleId: effectiveGarVehicleId,
      garageName: garName,
      issueDescription: garIssue,
      estimatedCostTzs: costNum,
    });
    setGarName('');
    setGarIssue('');
    setGarCost('');
    setShowGarageForm(false);
  };

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-[#0F172A]">
            Yard Operations — Import, PDI &amp; Garage
          </h1>
          <p className="text-xs text-[#475569] mt-0.5">
            Track Japan/Dubai vehicle imports through Dar Port (TPA/TRA/TBS), run Pre-Delivery Inspections, and manage workshop jobs.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab('import')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              tab === 'import'
                ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                : 'bg-white border border-[#E2E8F0] text-[#475569]'
            }`}
          >
            <Ship className="w-3.5 h-3.5" />
            Import &amp; Clearing ({importVehicles.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('pdi')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              tab === 'pdi'
                ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                : 'bg-white border border-[#E2E8F0] text-[#475569]'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            PDI Inspection ({pdiVehicles.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('garage')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              tab === 'garage'
                ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                : 'bg-white border border-[#E2E8F0] text-[#475569]'
            }`}
          >
            <Wrench className="w-3.5 h-3.5" />
            Garage &amp; Detailing ({garageJobs.length})
          </button>
        </div>
      </div>

      {/* TAB 1: IMPORT & PORT CLEARING TRACKER */}
      {tab === 'import' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-[#475569]">
              Monitor every incoming vehicle from overseas port shipment to Magomeni showroom arrival.
            </p>
            <button
              type="button"
              onClick={() => setShowImportForm(!showImportForm)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {showImportForm ? 'Cancel' : 'Register Incoming Import'}
            </button>
          </div>

          {showImportForm && (
            <form
              onSubmit={handleTrackImport}
              className="bg-white border border-[#BBF7D0] rounded-2xl p-5 space-y-3"
            >
              <p className="text-xs font-semibold text-[#0F172A]">
                Log New Vehicle Import Shipment
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input
                  type="text"
                  value={impMakeModel}
                  onChange={(e) => setImpMakeModel(e.target.value)}
                  placeholder="Make & Model (e.g. Toyota RAV4)"
                  className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                />
                <input
                  type="number"
                  value={impYear}
                  onChange={(e) => setImpYear(Number(e.target.value))}
                  placeholder="Year"
                  className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                />
                <input
                  type="text"
                  value={impChassis}
                  onChange={(e) => setImpChassis(e.target.value)}
                  placeholder="Chassis No. (e.g. ACA31-00921)"
                  className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs uppercase focus:outline-none"
                />
                <input
                  type="text"
                  value={impColor}
                  onChange={(e) => setImpColor(e.target.value)}
                  placeholder="Color"
                  className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                />
                <input
                  type="text"
                  value={impOrigin}
                  onChange={(e) => setImpOrigin(e.target.value)}
                  placeholder="Origin Port (Japan / Dubai / UK)"
                  className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                />
                <input
                  type="text"
                  value={impVesselBl}
                  onChange={(e) => setImpVesselBl(e.target.value)}
                  placeholder="Vessel & Bill of Lading (BL No.)"
                  className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                />
                <input
                  type="date"
                  value={impEta}
                  onChange={(e) => setImpEta(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                />
                {offices.length > 1 && (
                  <select
                    value={impOfficeId}
                    onChange={(e) => setImpOfficeId(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                  >
                    {offices.map((o) => (
                      <option key={o.id} value={o.id}>
                        Destination: {o.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <input
                  type="number"
                  value={impPrice}
                  onChange={(e) => setImpPrice(Number(e.target.value))}
                  placeholder="Target Selling Price (TZS)"
                  className="w-56 px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
                >
                  Save Shipment
                </button>
              </div>
            </form>
          )}

          {importVehicles.length === 0 ? (
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-8 text-center text-xs text-[#64748B]">
              No vehicles currently in transit or port clearing.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {importVehicles.map((veh) => {
                const currentStage: ImportClearingStage = veh.clearingStage || 'Ordered';
                const stageIdx = Math.max(0, CLEARING_STAGES.indexOf(currentStage));
                const progressPct = Math.round(((stageIdx + 1) / CLEARING_STAGES.length) * 100);
                const office = offices.find((o) => o.id === veh.officeId);

                return (
                  <div
                    key={veh.id}
                    className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-[#0F172A]">
                          {veh.makeModel} ({veh.year})
                        </p>
                        <p className="text-xs text-[#64748B] mt-0.5">
                          Chassis: <strong className="text-[#0F172A]">{veh.chassisNo}</strong> •{' '}
                          {veh.color} • Ref: {veh.regNumber}
                        </p>
                      </div>
                      <StatusBadge
                        variant={currentStage === 'At Yard' ? 'green' : 'amber'}
                      >
                        {currentStage}
                      </StatusBadge>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs">
                      <div>
                        <p className="text-[11px] text-[#64748B]">Origin &amp; Vessel / BL</p>
                        <p className="font-semibold text-[#0F172A]">
                          {veh.importOrigin || 'Japan Port'}
                        </p>
                        <p className="text-[11px] text-[#475569]">
                          {veh.vesselOrBlNo || 'BL Reference Pending'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-[#64748B]">ETA &amp; Target Yard</p>
                        <p className="font-semibold text-[#0F172A] tabular-nums">
                          {veh.etaDate || 'Confirmed'}
                        </p>
                        <p className="text-[11px] text-[#475569]">
                          {office?.name || 'Magomeni Main Yard'}
                        </p>
                      </div>
                    </div>

                    {/* 5-Stage Clearing Progress */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-[#334155]">
                          Clearing Progress
                        </span>
                        <span className="font-semibold text-[#14532D] tabular-nums">
                          Step {stageIdx + 1} / {CLEARING_STAGES.length} ({progressPct}%)
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[#F1F5F9] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#4ADE80] transition-all"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap gap-1 pt-1">
                        {CLEARING_STAGES.map((stage, idx) => (
                          <button
                            key={stage}
                            type="button"
                            onClick={() =>
                              updateVehicleImportStage({
                                vehicleId: veh.id,
                                clearingStage: stage,
                              })
                            }
                            className={`px-2 py-1 rounded-lg text-[10px] font-semibold border cursor-pointer ${
                              idx <= stageIdx
                                ? 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]'
                                : 'bg-white text-[#64748B] border-[#E2E8F0] hover:bg-[#F8FAFC]'
                            }`}
                          >
                            {idx + 1}. {stage}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: PRE-DELIVERY INSPECTION (PDI) WORKBENCH */}
      {tab === 'pdi' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {pdiVehicles.map((veh) => {
            const passedCount = PDI_ITEMS.filter((item) =>
              Boolean(veh.pdiChecklist?.[item.key])
            ).length;
            const pct = Math.round((passedCount / PDI_ITEMS.length) * 100);
            const allPassed = passedCount === PDI_ITEMS.length;

            return (
              <div
                key={veh.id}
                className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-[#0F172A]">
                      {veh.makeModel} ({veh.year})
                    </p>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      Plate: <strong className="text-[#0F172A]">{veh.regNumber}</strong> •{' '}
                      {veh.color} • {veh.mileageKm.toLocaleString('en-US')} km
                    </p>
                  </div>
                  <StatusBadge variant={allPassed ? 'green' : 'amber'}>
                    {allPassed ? 'PDI Passed (6/6)' : `${passedCount}/6 Passed`}
                  </StatusBadge>
                </div>

                <div className="w-full h-2 rounded-full bg-[#F1F5F9] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#4ADE80] transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {PDI_ITEMS.map((item) => {
                    const checked = Boolean(veh.pdiChecklist?.[item.key]);
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => toggleVehiclePdi(veh.id, item.key)}
                        className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium text-left cursor-pointer ${
                          checked
                            ? 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]'
                            : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-white'
                        }`}
                      >
                        {checked ? (
                          <CheckSquare className="w-3.5 h-3.5 shrink-0 text-[#15803D]" />
                        ) : (
                          <Square className="w-3.5 h-3.5 shrink-0 text-[#94A3B8]" />
                        )}
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0] text-[11px] text-[#64748B]">
                  <span>
                    {veh.pdiChecklist?.inspectedBy
                      ? `Inspected by ${veh.pdiChecklist.inspectedBy} (${veh.pdiChecklist.inspectedDate})`
                      : 'Not inspected yet'}
                  </span>
                  {allPassed && veh.status !== 'Ready for Delivery' && veh.status !== 'Available' && (
                    <button
                      type="button"
                      onClick={() => updateVehicleStatus(veh.id, 'Ready for Delivery')}
                      className="px-3 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-[11px] font-semibold cursor-pointer"
                    >
                      Mark Ready for Delivery
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 3: GARAGE, WORKSHOP & DETAILING JOBS */}
      {tab === 'garage' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-[#475569]">
              Send yard vehicles for mechanical repair, AC service, or showroom detailing — costs link directly to Yard Expenses for Boss approval.
            </p>
            <button
              type="button"
              onClick={() => setShowGarageForm(!showGarageForm)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {showGarageForm ? 'Cancel' : 'Send Car to Garage'}
            </button>
          </div>

          {showGarageForm && (
            <form
              onSubmit={handleCreateGarageJob}
              className="bg-white border border-[#BBF7D0] rounded-2xl p-5 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={effectiveGarVehicleId}
                  onChange={(e) => setGarVehicleId(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                >
                  {yardPool.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.makeModel} ({v.regNumber})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={garName}
                  onChange={(e) => setGarName(e.target.value)}
                  placeholder="Garage / Workshop (e.g. Magomeni Auto Care)"
                  className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                />
                <input
                  type="number"
                  value={garCost}
                  onChange={(e) => setGarCost(e.target.value)}
                  placeholder="Estimated Cost (TZS)"
                  className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                />
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={garIssue}
                  onChange={(e) => setGarIssue(e.target.value)}
                  placeholder="Work required (e.g. Replace brake pads, AC regas, buffing)..."
                  className="flex-1 px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer shrink-0"
                >
                  Log Garage Job &amp; Submit Cost
                </button>
              </div>
            </form>
          )}

          <div className="space-y-2.5">
            {garageJobs.map((job) => {
              const requester = staff.find((s) => s.id === job.requestedByStaffId);
              return (
                <div
                  key={job.id}
                  className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-bold text-[#0F172A]">
                        {job.vehicleLabel} ({job.regNumber})
                      </p>
                      <StatusBadge
                        variant={
                          job.status === 'Completed'
                            ? 'green'
                            : job.status === 'Pending Approval'
                            ? 'amber'
                            : 'neutral'
                        }
                      >
                        {job.status}
                      </StatusBadge>
                    </div>
                    <p className="text-xs text-[#334155] mt-1">
                      <strong>{job.garageName}</strong> — {job.issueDescription}
                    </p>
                    <p className="text-[11px] text-[#64748B] mt-0.5">
                      Est. Cost: <strong className="text-[#0F172A] tabular-nums">{formatTzs(job.estimatedCostTzs)}</strong> • Logged {job.date} by {requester?.fullName || 'Operations'}
                    </p>
                  </div>

                  <select
                    value={job.status}
                    onChange={(e) =>
                      updateGarageJobStatus(job.id, e.target.value as GarageJobStatus)
                    }
                    aria-label={`Garage status for ${job.regNumber}`}
                    className="px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] focus:outline-none shrink-0"
                  >
                    <option value="Pending Approval">Pending Approval</option>
                    <option value="In Garage">In Garage</option>
                    <option value="Quality Check">Quality Check</option>
                    <option value="Completed">Completed</option>
                  </select>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
