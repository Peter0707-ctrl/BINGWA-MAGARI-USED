import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  KeyRound,
  Pencil,
  Plus,
  Printer,
  Search,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { NidaInput } from '../components/NidaInput';
import { StatusBadge } from '../components/StatusBadge';
import { VaultImage } from '../components/VaultImage';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import type {
  LocalPurchaseVerification,
  SaleRecord,
  Vehicle,
  VehicleDocs,
  VehicleStatus,
} from '../types/app';
import {
  compressAndStoreDocument,
  downloadStoredDocument,
  resolveDocumentUrl,
} from '../utils/documentStorage';
import {
  formatReadableDate,
  formatTzs,
  getLocalTodayIso,
} from '../utils/formatters';
import { logError } from '../utils/logger';
import {
  formatTinInput,
  validateTanzanianNida,
  validateTanzanianTin,
} from '../utils/validation';

export function VehiclesKeysPage() {
  const {
    vehicles,
    sales,
    offices,
    staff,
    currentUser,
    hasPermission,
    addVehicle,
    updateVehicleStatus,
    assignVehicleKey,
    toggleVehicleDoc,
    toggleVehiclePdi,
    toggleVehicleOnlinePost,
    setVehiclePhoto,
    updateVehicleSpecs,
    updateSaleContract,
    softDeleteRecord,
  } = useApp();
  const { notify } = useNotifications();

  const [tab, setTab] = useState<'available' | 'sold'>('available');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [keyModalVehicle, setKeyModalVehicle] = useState<Vehicle | null>(null);
  const [selectedKeyHolder, setSelectedKeyHolder] = useState<string>('VAULT');
  const [addCarModal, setAddCarModal] = useState(false);
  const [localBuyModal, setLocalBuyModal] = useState(false);
  const [inspectLegalVehicle, setInspectLegalVehicle] = useState<Vehicle | null>(null);

  // Tanzania Local Vehicle Purchase (Anti-Theft Verification) form state
  const [lbMakeModel, setLbMakeModel] = useState('');
  const [lbYear, setLbYear] = useState(2016);
  const [lbRegNumber, setLbRegNumber] = useState('');
  const [lbChassisNo, setLbChassisNo] = useState('');
  const [lbEngineNo, setLbEngineNo] = useState('');
  const [lbColor, setLbColor] = useState('');
  const [lbMileageKm, setLbMileageKm] = useState(0);
  const [lbOfficeId, setLbOfficeId] = useState(offices[0]?.id || '');
  const [lbBuyingPrice, setLbBuyingPrice] = useState(0);
  const [lbSellingPrice, setLbSellingPrice] = useState(0);
  const [lbSellerName, setLbSellerName] = useState('');
  const [lbSellerPhone, setLbSellerPhone] = useState('');
  const [lbSellerNida, setLbSellerNida] = useState('');
  const [lbSellerTin, setLbSellerTin] = useState('');
  const [lbSellerAddress, setLbSellerAddress] = useState('');
  const [lbWitness1Name, setLbWitness1Name] = useState('');
  const [lbWitness1Phone, setLbWitness1Phone] = useState('');
  const [lbWitness1Nida, setLbWitness1Nida] = useState('');
  const [lbWitness2Name, setLbWitness2Name] = useState('');
  const [lbWitness2Phone, setLbWitness2Phone] = useState('');
  const [lbPoliceRef, setLbPoliceRef] = useState('');
  const [lbSellerIdFile, setLbSellerIdFile] = useState('');
  const [lbSellerIdFileDataUrl, setLbSellerIdFileDataUrl] = useState<string | undefined>(undefined);
  const [lbRegCardFile, setLbRegCardFile] = useState('');
  const [lbRegCardFileDataUrl, setLbRegCardFileDataUrl] = useState<string | undefined>(undefined);
  const [lbAgreementFile, setLbAgreementFile] = useState('');
  const [lbAgreementFileDataUrl, setLbAgreementFileDataUrl] = useState<string | undefined>(undefined);
  const [lbChecks, setLbChecks] = useState({
    originalRegCardVerified: false,
    traOwnershipChecked: false,
    policeInterpolClearance: false,
    chassisEnginePhysicalMatch: false,
    bankLoanLienFreeChecked: false,
    localGovtLetterVerified: false,
    signedAgreementVerified: false,
  });
  const [editVehicle, setEditVehicle] = useState<Vehicle | null>(null);
  const [editMakeModel, setEditMakeModel] = useState('');
  const [editYear, setEditYear] = useState(2017);
  const [editRegNumber, setEditRegNumber] = useState('');
  const [editChassisNo, setEditChassisNo] = useState('');
  const [editEngineNumber, setEditEngineNumber] = useState('');
  const [editColor, setEditColor] = useState('');
  const [editMileageKm, setEditMileageKm] = useState(0);
  const [editFuelType, setEditFuelType] = useState<NonNullable<Vehicle['fuelType']>>('Petrol');
  const [editTransmission, setEditTransmission] = useState<NonNullable<Vehicle['transmission']>>('Automatic');
  const [editOfficeId, setEditOfficeId] = useState('');
  const [editSellingPriceTzs, setEditSellingPriceTzs] = useState(0);
  const [contractModalSale, setContractModalSale] = useState<SaleRecord | null>(null);
  const [deleteVehicleTarget, setDeleteVehicleTarget] = useState<Vehicle | null>(null);
  const [deleteVehicleReason, setDeleteVehicleReason] = useState('');

  // Add vehicle form
  const [makeModel, setMakeModel] = useState('');
  const [year, setYear] = useState(2017);
  const [regNumber, setRegNumber] = useState('');
  const [chassisNo, setChassisNo] = useState('');
  const [color, setColor] = useState('');
  const [mileageKm, setMileageKm] = useState(0);
  const [officeId, setOfficeId] = useState(offices[0]?.id || '');
  const [buyingPriceTzs, setBuyingPriceTzs] = useState(0);
  const [sellingPriceTzs, setSellingPriceTzs] = useState(0);
  const [newPhotoDataUrl, setNewPhotoDataUrl] = useState('');

  const canSeeCost = hasPermission('view_cost_profit');
  const canManageVehicles = hasPermission('manage_vehicles');
  const canManageKeys = hasPermission('manage_keys');
  const canManageDocs = hasPermission('manage_documents');

  const activeStaff = staff.filter((s) => s.status === 'Active');

  const availablePool = vehicles.filter(
    (v) => v.status !== 'Sold' && v.status !== 'Lipa Polepole' && v.status !== 'Delivered'
  );
  const soldPool = vehicles.filter(
    (v) => v.status === 'Sold' || v.status === 'Lipa Polepole' || v.status === 'Delivered'
  );

  const filteredAvailable = availablePool.filter((v) => {
    if (statusFilter === 'NO_PHOTO') {
      if (v.photoDataUrl) return false;
    } else if (statusFilter === 'IMPORT_PREP') {
      if (
        ![
          'In Garage',
          'Ordering in Progress',
          'In Transit',
          'Arrived',
          'Under Inspection',
          'Ready for Delivery',
        ].includes(v.status)
      ) {
        return false;
      }
    } else if (statusFilter !== 'ALL' && v.status !== statusFilter) {
      return false;
    }
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      v.makeModel.toLowerCase().includes(q) ||
      v.regNumber.toLowerCase().includes(q) ||
      v.chassisNo.toLowerCase().includes(q)
    );
  });

  const canSeeAllSold =
    hasPermission('view_all_staff_reports') ||
    hasPermission('manage_documents') ||
    hasPermission('manage_vehicles');

  const filteredSold = soldPool.filter((v) => {
    const linkedSale = sales.find((s) => s.vehicleId === v.id);
    if (!canSeeAllSold && linkedSale && linkedSale.salesStaffId !== currentUser?.id) {
      return false;
    }
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      v.makeModel.toLowerCase().includes(q) ||
      v.regNumber.toLowerCase().includes(q) ||
      (linkedSale?.customerName.toLowerCase().includes(q) ?? false)
    );
  });

  const handleAttachContractFile = async (
    saleId: string,
    e: ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const stored = await compressAndStoreDocument(file, { fileName: file.name });
      updateSaleContract(
        saleId,
        {
          contractFileName: file.name,
          contractSigned: true,
        },
        stored.ref
      );
      notify({
        title: 'Contract Saved',
        message: `${file.name} archived and attached to vehicle contract.`,
        tone: 'success',
      });
    } catch (err) {
      logError('VehiclesKeys', 'Contract upload failed', err);
      notify({
        title: 'Contract Upload Failed',
        message: err instanceof Error ? err.message : 'Could not store contract file.',
        tone: 'danger',
      });
    }
  };

  const handleVehiclePhotoUpload = async (
    vehicleId: string,
    e: ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const result = await compressAndStoreDocument(file, {
        fileName: file.name,
        maxDimension: 1280,
        targetMaxBytes: 180 * 1024,
      });
      setVehiclePhoto(vehicleId, result.ref);
      notify({
        title: 'Photo Updated',
        message: `${file.name} saved to vehicle card.`,
        tone: 'success',
      });
    } catch (err) {
      logError('VehiclesKeys', 'Vehicle photo upload failed', err);
      notify({
        title: 'Photo Upload Failed',
        message: err instanceof Error ? err.message : 'Could not store photo.',
        tone: 'danger',
      });
    }
  };

  const handleAddVehicle = (e: FormEvent) => {
    e.preventDefault();
    if (!makeModel.trim() || !regNumber.trim()) {
      notify({
        title: 'Missing Vehicle Details',
        message: 'Please provide vehicle make/model and registration plate.',
        tone: 'warning',
      });
      return;
    }
    addVehicle({
      makeModel,
      year: Number(year) || 2017,
      regNumber,
      chassisNo: chassisNo || 'CHASSIS-PENDING',
      color,
      mileageKm: Number(mileageKm) || 0,
      officeId,
      buyingPriceTzs: Number(buyingPriceTzs) || 0,
      sellingPriceTzs: Number(sellingPriceTzs) || 0,
      photoDataUrl: newPhotoDataUrl || undefined,
    });
    setMakeModel('');
    setRegNumber('');
    setChassisNo('');
    setNewPhotoDataUrl('');
    setAddCarModal(false);
  };

  const handleSaveKeyHandoff = (e: FormEvent) => {
    e.preventDefault();
    if (!keyModalVehicle) return;
    assignVehicleKey(keyModalVehicle.id, selectedKeyHolder);
    setKeyModalVehicle(null);
  };

  const lbVerifiedCount = Object.values(lbChecks).filter(Boolean).length;
  const lbAllSafe = lbVerifiedCount === 7;

  const handleSaveLocalBuy = (e: FormEvent) => {
    e.preventDefault();
    if (
      !lbMakeModel.trim() ||
      !lbRegNumber.trim() ||
      !lbChassisNo.trim() ||
      !lbSellerName.trim() ||
      !lbSellerNida.trim() ||
      !lbWitness1Name.trim()
    ) {
      notify({
        title: 'Missing Mandatory Legal Details',
        message: 'Fill vehicle plate/chassis, seller NIDA, and at least Witness 1 before saving.',
        tone: 'warning',
      });
      return;
    }
    const sellerNidaCheck = validateTanzanianNida(lbSellerNida, 'Seller NIDA Number', true);
    if (!sellerNidaCheck.ok) {
      notify({
        title: 'Invalid Seller NIDA',
        message: sellerNidaCheck.reason || 'Seller NIDA must be exactly 20 digits.',
        tone: 'danger',
      });
      return;
    }
    const sellerTinCheck = validateTanzanianTin(lbSellerTin, 'Seller TRA TIN', false);
    if (!sellerTinCheck.ok) {
      notify({
        title: 'Invalid Seller TIN',
        message: sellerTinCheck.reason || 'Seller TIN must be exactly 9 digits.',
        tone: 'danger',
      });
      return;
    }
    const witnessNidaCheck = validateTanzanianNida(lbWitness1Nida, 'Witness 1 NIDA', false);
    if (!witnessNidaCheck.ok) {
      notify({
        title: 'Invalid Witness 1 NIDA',
        message: witnessNidaCheck.reason || 'Witness 1 NIDA must be 20 digits if provided.',
        tone: 'danger',
      });
      return;
    }
    if (!lbAllSafe) {
      notify({
        title: 'Ownership Verification Incomplete',
        message: `Only ${lbVerifiedCount}/7 ownership checks verified. Complete all 7 checks before saving.`,
        tone: 'danger',
      });
      return;
    }
    const verification: LocalPurchaseVerification = {
      sellerFullName: lbSellerName.trim(),
      sellerPhone: lbSellerPhone.trim(),
      sellerNida: sellerNidaCheck.formatted,
      sellerTin: sellerTinCheck.formatted || undefined,
      sellerAddress: lbSellerAddress.trim(),
      witness1Name: lbWitness1Name.trim(),
      witness1Phone: lbWitness1Phone.trim(),
      witness1Nida: witnessNidaCheck.formatted || undefined,
      witness2Name: lbWitness2Name.trim() || undefined,
      witness2Phone: lbWitness2Phone.trim() || undefined,
      ...lbChecks,
      policeClearanceRef: lbPoliceRef.trim() || undefined,
      sellerIdFileName: lbSellerIdFile || undefined,
      sellerIdFileDataUrl: lbSellerIdFileDataUrl,
      regCardFileName: lbRegCardFile || undefined,
      regCardFileDataUrl: lbRegCardFileDataUrl,
      agreementFileName: lbAgreementFile || undefined,
      agreementFileDataUrl: lbAgreementFileDataUrl,
      verifiedByStaffName: currentUser?.fullName || 'Director / Inspector',
      verifiedDate: getLocalTodayIso(),
    };

    addVehicle({
      makeModel: lbMakeModel,
      year: Number(lbYear) || 2016,
      regNumber: lbRegNumber,
      chassisNo: lbChassisNo,
      engineNumber: lbEngineNo || undefined,
      color: lbColor,
      mileageKm: Number(lbMileageKm) || 0,
      officeId: lbOfficeId,
      buyingPriceTzs: Number(lbBuyingPrice) || 0,
      sellingPriceTzs: Number(lbSellingPrice) || 0,
      sourceType: 'Local Purchase (TZ Individual)',
      localPurchaseVerification: verification,
    });

    setLbMakeModel('');
    setLbRegNumber('');
    setLbChassisNo('');
    setLbEngineNo('');
    setLbSellerName('');
    setLbSellerPhone('');
    setLbSellerNida('');
    setLbSellerTin('');
    setLbSellerAddress('');
    setLbWitness1Name('');
    setLbWitness1Phone('');
    setLbWitness1Nida('');
    setLbWitness2Name('');
    setLbWitness2Phone('');
    setLbPoliceRef('');
    setLbSellerIdFile('');
    setLbSellerIdFileDataUrl(undefined);
    setLbRegCardFile('');
    setLbRegCardFileDataUrl(undefined);
    setLbAgreementFile('');
    setLbAgreementFileDataUrl(undefined);
    setLbChecks({
      originalRegCardVerified: false,
      traOwnershipChecked: false,
      policeInterpolClearance: false,
      chassisEnginePhysicalMatch: false,
      bankLoanLienFreeChecked: false,
      localGovtLetterVerified: false,
      signedAgreementVerified: false,
    });
    setLocalBuyModal(false);
  };

  const openEditModal = (veh: Vehicle) => {
    setEditVehicle(veh);
    setEditMakeModel(veh.makeModel);
    setEditYear(veh.year);
    setEditRegNumber(veh.regNumber);
    setEditChassisNo(veh.chassisNo);
    setEditEngineNumber(veh.engineNumber || '');
    setEditColor(veh.color);
    setEditMileageKm(veh.mileageKm);
    setEditFuelType(veh.fuelType || 'Petrol');
    setEditTransmission(veh.transmission || 'Automatic');
    setEditOfficeId(veh.officeId);
    setEditSellingPriceTzs(veh.sellingPriceTzs);
  };

  const handleSaveEditSpecs = (e: FormEvent) => {
    e.preventDefault();
    if (!editVehicle) return;
    if (!editMakeModel.trim() || !editRegNumber.trim()) {
      notify({
        title: 'Missing Details',
        message: 'Enter vehicle make/model and registration plate.',
        tone: 'warning',
      });
      return;
    }
    updateVehicleSpecs({
      vehicleId: editVehicle.id,
      makeModel: editMakeModel,
      year: Number(editYear) || editVehicle.year,
      regNumber: editRegNumber,
      chassisNo: editChassisNo || editVehicle.chassisNo,
      engineNumber: editEngineNumber || undefined,
      color: editColor || editVehicle.color,
      mileageKm: Number(editMileageKm) || 0,
      fuelType: editFuelType,
      transmission: editTransmission,
      officeId: editOfficeId || editVehicle.officeId,
      sellingPriceTzs: Number(editSellingPriceTzs) || editVehicle.sellingPriceTzs,
    });
    setEditVehicle(null);
  };

  const handleCopyListing = async (veh: Vehicle) => {
    const officeName = offices.find((o) => o.id === veh.officeId)?.name || 'Magomeni Yard';
    const text = [
      `${veh.makeModel} (${veh.year})`,
      `Plate: ${veh.regNumber} | Color: ${veh.color}`,
      `Mileage: ${veh.mileageKm.toLocaleString('en-US')} km`,
      `Price: ${formatTzs(veh.sellingPriceTzs)}`,
      `Location: Bingwa Magari Used — ${officeName}`,
      `Status: ${veh.status}`,
    ].join('\n');
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      // ignore clipboard restrictions
    }
    notify({
      title: 'Listing Copied',
      message: `${veh.makeModel} (${veh.regNumber}) ready to paste.`,
      tone: 'success',
    });
  };

  const statusBadgeVariant = (status: VehicleStatus) => {
    switch (status) {
      case 'Available':
      case 'Ready for Delivery':
        return 'green';
      case 'Test Drive':
      case 'Reserved':
      case 'In Garage':
      case 'Lipa Polepole':
      case 'Ordering in Progress':
      case 'In Transit':
      case 'Arrived':
      case 'Under Inspection':
        return 'amber';
      default:
        return 'neutral';
    }
  };

  const docLabels: Array<{ key: keyof VehicleDocs; label: string }> = [
    { key: 'regCard', label: 'Reg Card' },
    { key: 'insurance', label: 'Insurance' },
    { key: 'traClearance', label: 'TRA' },
    { key: 'importPapers', label: 'Import' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-[#0F172A]">
            Vehicles, Key Custody &amp; Document Vault
          </h1>
          <p className="text-xs text-[#475569] mt-0.5">
            Stock Intake: <strong>Director &amp; Secretary</strong> • Track showroom stock, keys, and signed vehicle contracts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('available')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              tab === 'available'
                ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                : 'bg-white border border-[#E2E8F0] text-[#475569]'
            }`}
          >
            Available Cars ({availablePool.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('sold')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              tab === 'sold'
                ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                : 'bg-white border border-[#E2E8F0] text-[#475569]'
            }`}
          >
            Sold &amp; Contracts ({soldPool.length})
          </button>
          {canManageVehicles && tab === 'available' && (
            <>
              <button
                type="button"
                onClick={() => setLocalBuyModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-semibold cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-[#4ADE80]" />
                Buy Local Car (TZ Legal Check)
              </button>
              <button
                type="button"
                onClick={() => setAddCarModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Vehicle
              </button>
            </>
          )}
        </div>
      </div>

      {tab === 'available' && (
        <>
          {/* Search & Status Filters */}
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-0 sm:min-w-[220px]">
              <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search make, model, plate (e.g. T 418 DQR)..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(['ALL', 'Available', 'Test Drive', 'Reserved', 'IMPORT_PREP', 'NO_PHOTO'] as const).map(
                (status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setStatusFilter(status)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                      statusFilter === status
                        ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                        : 'bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0]'
                    }`}
                  >
                    {status === 'ALL'
                      ? 'All Active'
                      : status === 'IMPORT_PREP'
                      ? 'Import / Garage / Prep'
                      : status === 'NO_PHOTO'
                      ? 'Needs Photo'
                      : status}
                  </button>
                )
              )}
            </div>
          </div>

          {/* Available Vehicles Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredAvailable.map((veh) => {
              const office = offices.find((o) => o.id === veh.officeId);
              const margin = veh.sellingPriceTzs - veh.buyingPriceTzs;
              const docsComplete = Object.values(veh.docs).every(Boolean);

              return (
                <div
                  key={veh.id}
                  className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    {veh.photoDataUrl && (
                      <VaultImage
                        src={veh.photoDataUrl}
                        alt={veh.makeModel}
                        className="w-full h-36 object-cover rounded-xl border border-[#E2E8F0] mb-3"
                      />
                    )}
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-[#0F172A]">
                          {veh.makeModel} ({veh.year})
                        </p>
                        <p className="text-xs text-[#64748B] mt-0.5">
                          Plate: <strong className="text-[#0F172A]">{veh.regNumber}</strong> •{' '}
                          {veh.color} • {veh.mileageKm.toLocaleString('en-US')} km
                        </p>
                        <p className="text-[11px] text-[#64748B] mt-0.5">
                          Chassis: <span className="font-medium text-[#334155]">{veh.chassisNo}</span> •{' '}
                          <span className={veh.photoDataUrl ? 'text-[#15803D] font-medium' : 'text-[#B45309] font-medium'}>
                            {veh.photoDataUrl ? 'Listing Photo Ready' : 'Needs Photo'}
                          </span>
                        </p>
                        {veh.localPurchaseVerification && (
                          <button
                            type="button"
                            onClick={() => setInspectLegalVehicle(veh)}
                            className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#DCFCE7] border border-[#86EFAC] text-[#15803D] text-[10px] font-bold hover:bg-[#BBF7D0]"
                          >
                            <ShieldCheck className="w-3 h-3" />
                            TZ Local Buy-In Legal Dossier (7/7 Safe) — View
                          </button>
                        )}
                        {veh.sourceType === 'Imported (30-45 Days)' && (
                          <span className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E0F2FE] text-[#0369A1] text-[10px] font-bold">
                            Overseas Import ({veh.importLeadTimeDays || '30-45 Days'})
                            {veh.clearingStage ? ` • ${veh.clearingStage}` : ''}
                          </span>
                        )}
                        {veh.isConsignment && (
                          <span className="mt-1.5 ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] text-[10px] font-bold">
                            Consignment • Owner Payout: {formatTzs(veh.consignmentAgreedPayoutTzs || 0)}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {canManageVehicles && (
                          <>
                            <label className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] hover:bg-[#DCFCE7] text-[#14532D] text-[10px] font-semibold cursor-pointer">
                              <Upload className="w-3 h-3" />
                              {veh.photoDataUrl ? 'Change Photo' : 'Add Photo'}
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => handleVehiclePhotoUpload(veh.id, e)}
                                className="hidden"
                              />
                            </label>
                            {veh.photoDataUrl && (
                              <button
                                type="button"
                                onClick={() => setVehiclePhoto(veh.id, '')}
                                title="Remove photo"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#E2E8F0] hover:bg-[#FEE2E2] text-[#64748B] hover:text-[#991B1B] text-[10px] font-semibold cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditModal(veh)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#334155] text-[10px] font-semibold cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit Specs
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopyListing(veh)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#334155] text-[10px] font-semibold cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          Copy Listing
                        </button>
                        <StatusBadge variant={statusBadgeVariant(veh.status)}>
                          {veh.status}
                        </StatusBadge>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2.5 p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs">
                      <div>
                        <p className="text-[11px] text-[#64748B]">Selling Price</p>
                        <p className="font-bold text-[#0F172A] tabular-nums">
                          {formatTzs(veh.sellingPriceTzs)}
                        </p>
                      </div>
                      {canSeeCost ? (
                        <div>
                          <p className="text-[11px] text-[#64748B]">
                            Secret Cost / Margin
                          </p>
                          <p className="font-semibold text-[#14532D] tabular-nums">
                            +{formatTzs(margin)}
                          </p>
                          <p className="text-[10px] text-[#64748B] tabular-nums">
                            Cost: {formatTzs(veh.buyingPriceTzs)}
                          </p>
                        </div>
                      ) : (
                        <div>
                          <p className="text-[11px] text-[#64748B]">Yard Location</p>
                          <p className="font-medium text-[#0F172A]">
                            {office?.name || 'Magomeni Main Yard'}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Key Custody */}
                    <div className="mt-3 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 text-[#334155]">
                        <KeyRound className="w-3.5 h-3.5 text-[#16A34A]" />
                        <span>
                          Key: <strong>{veh.keyHolderName}</strong>
                        </span>
                      </div>
                      {canManageKeys && veh.status !== 'Sold' && (
                        <button
                          type="button"
                          onClick={() => {
                            setKeyModalVehicle(veh);
                            setSelectedKeyHolder(veh.keyHolderStaffId || 'VAULT');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] hover:bg-[#DCFCE7] text-[#14532D] text-[11px] font-semibold cursor-pointer"
                        >
                          Handover Key
                        </button>
                      )}
                    </div>

                    {/* Document Vault Checkboxes */}
                    <div className="mt-3 pt-3 border-t border-[#E2E8F0]">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[11px] font-semibold text-[#64748B] inline-flex items-center gap-1">
                          <FileCheck2 className="w-3.5 h-3.5 text-[#16A34A]" />
                          Document Vault
                        </span>
                        <span className="text-[11px] font-medium text-[#475569]">
                          {docsComplete ? 'All Verified' : 'Missing Docs'}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {docLabels.map((doc) => {
                          const ok = veh.docs[doc.key];
                          return (
                            <button
                              key={doc.key}
                              type="button"
                              disabled={!canManageDocs}
                              onClick={() => toggleVehicleDoc(veh.id, doc.key)}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border ${
                                ok
                                  ? 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]'
                                  : 'bg-[#FEE2E2] text-[#991B1B] border-[#FECACA]'
                              } ${canManageDocs ? 'cursor-pointer' : 'cursor-default'}`}
                            >
                              {ok ? (
                                <CheckSquare className="w-3 h-3" />
                              ) : (
                                <Square className="w-3 h-3" />
                              )}
                              {doc.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Pre-Delivery Inspection (PDI) Checklist (Operations / Boss / Secretary) */}
                    {canManageVehicles && (
                      <div className="mt-3 pt-3 border-t border-[#E2E8F0]">
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[11px] font-semibold text-[#64748B]">
                            Pre-Delivery Inspection (PDI)
                          </span>
                          <span className="text-[11px] font-medium text-[#475569]">
                            {[
                              veh.pdiChecklist?.engineOk,
                              veh.pdiChecklist?.tiresOk,
                              veh.pdiChecklist?.acOk,
                              veh.pdiChecklist?.lightsOk,
                              veh.pdiChecklist?.batteryOk,
                              veh.pdiChecklist?.spareAndJackOk,
                            ].filter(Boolean).length}
                            /6 Passed
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(
                            [
                              { key: 'engineOk', label: 'Engine' },
                              { key: 'tiresOk', label: 'Tires' },
                              { key: 'acOk', label: 'AC' },
                              { key: 'lightsOk', label: 'Lights' },
                              { key: 'batteryOk', label: 'Battery' },
                              { key: 'spareAndJackOk', label: 'Spare/Jack' },
                            ] as const
                          ).map((item) => {
                            const passed = Boolean(veh.pdiChecklist?.[item.key]);
                            return (
                              <button
                                key={item.key}
                                type="button"
                                onClick={() => toggleVehiclePdi(veh.id, item.key)}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-medium border cursor-pointer ${
                                  passed
                                    ? 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]'
                                    : 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0]'
                                }`}
                              >
                                {passed ? '✓ ' : '+ '}
                                {item.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Online Listing Tracker (IT / Boss) */}
                    {(hasPermission('manage_it_assets') || canSeeCost) && (
                      <div className="mt-3 pt-3 border-t border-[#E2E8F0]">
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[11px] font-semibold text-[#64748B]">
                            Online Listing Channels
                          </span>
                          <span className="text-[10px] text-[#64748B]">
                            Click to mark Posted
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(
                            [
                              { key: 'instagram', label: 'Instagram' },
                              { key: 'tiktok', label: 'TikTok' },
                              { key: 'website', label: 'Website' },
                            ] as const
                          ).map((ch) => {
                            const posted = Boolean(veh.postedOnline?.[ch.key]);
                            return (
                              <button
                                key={ch.key}
                                type="button"
                                onClick={() => toggleVehicleOnlinePost(veh.id, ch.key)}
                                className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border cursor-pointer ${
                                  posted
                                    ? 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]'
                                    : 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0]'
                                }`}
                              >
                                {posted ? 'Posted: ' : 'Pending: '}
                                {ch.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Quick Status Selector for authorized managers */}
                  {canManageVehicles && veh.status !== 'Sold' && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0] text-xs">
                      <div className="flex items-center gap-2">
                        <span className="text-[#64748B]">Yard Status:</span>
                        <select
                          value={veh.status}
                          onChange={(e) =>
                            updateVehicleStatus(veh.id, e.target.value as VehicleStatus)
                          }
                          aria-label={`Change status for ${veh.regNumber}`}
                          className="px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] focus:outline-none"
                        >
                          <option value="Available">Available</option>
                          <option value="Test Drive">Test Drive</option>
                          <option value="Reserved">Reserved</option>
                          <option value="In Garage">In Garage</option>
                          <option value="Ordering in Progress">Ordering in Progress</option>
                          <option value="In Transit">In Transit</option>
                          <option value="Arrived">Arrived</option>
                          <option value="Under Inspection">Under Inspection</option>
                          <option value="Ready for Delivery">Ready for Delivery</option>
                          <option value="Delivered">Delivered</option>
                          <option value="Lipa Polepole">Lipa Polepole</option>
                        </select>
                      </div>
                      {veh.status !== 'Lipa Polepole' && veh.status !== 'Delivered' && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteVehicleTarget(veh);
                            setDeleteVehicleReason('');
                          }}
                          title="Move vehicle to Recycle Bin"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#FECACA] hover:bg-[#FEE2E2] text-[#991B1B] text-[11px] font-semibold cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* TAB 2: SOLD CARS, DOCUMENTATION & PRE-RELEASE CONTRACTS */}
      {tab === 'sold' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-0 sm:min-w-[220px]">
              <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search sold car, plate, or buyer name..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
              />
            </div>
            <p className="text-xs text-[#64748B]">
              Includes Full-Payment Sold &amp; Lipa Polepole Released Vehicles
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredSold.map((veh) => {
              const linkedSale = sales.find((s) => s.vehicleId === veh.id);
              const seller = staff.find((s) => s.id === linkedSale?.salesStaffId);
              const contract = linkedSale?.contract;
              const contractItems: Array<{
                key:
                  | 'contractSigned'
                  | 'buyerIdVerified'
                  | 'traTransferFiled'
                  | 'handoverChecklistSigned';
                label: string;
              }> = [
                { key: 'contractSigned', label: 'Sale Contract Signed' },
                { key: 'buyerIdVerified', label: 'Buyer NIDA / ID Verified' },
                { key: 'traTransferFiled', label: 'TRA Transfer Filed' },
                { key: 'handoverChecklistSigned', label: 'Pre-Pickup Handover Signed' },
              ];

              return (
                <div
                  key={veh.id}
                  className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4"
                >
                  {veh.photoDataUrl && (
                    <VaultImage
                      src={veh.photoDataUrl}
                      alt={veh.makeModel}
                      className="w-full h-36 object-cover rounded-xl border border-[#E2E8F0]"
                    />
                  )}
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-[#0F172A]">
                        {veh.makeModel} ({veh.year})
                      </p>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        Plate: <strong className="text-[#0F172A]">{veh.regNumber}</strong> •{' '}
                        Chassis: {veh.chassisNo}
                      </p>
                    </div>
                    <StatusBadge
                      variant={veh.status === 'Sold' ? 'green' : 'amber'}
                    >
                      {veh.status}
                    </StatusBadge>
                  </div>

                  {/* Buyer & Sale Info */}
                  {linkedSale ? (
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <p className="text-[11px] text-[#64748B]">Buyer Name</p>
                        <p className="font-semibold text-[#0F172A]">
                          {linkedSale.customerName}
                        </p>
                        <p className="text-[11px] text-[#64748B]">
                          {linkedSale.customerPhone}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-[#64748B]">Sale &amp; Card Custody</p>
                        <p className="font-semibold text-[#0F172A] tabular-nums">
                          {formatTzs(linkedSale.totalPriceTzs)}
                        </p>
                        <p className="text-[11px] text-[#14532D]">
                          {linkedSale.cardHeldStatus}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-[#64748B]">Sold By</p>
                        <p className="font-medium text-[#0F172A]">
                          {seller?.fullName || 'Sales'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-[#64748B]">Buyer NIDA / ID</p>
                        <p className="font-medium text-[#0F172A] tabular-nums">
                          {linkedSale.customerNida}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-[#64748B]">
                      No linked sale record found for this vehicle.
                    </p>
                  )}

                  {/* Vehicle Documentation Vault */}
                  <div>
                    <p className="text-[11px] font-semibold text-[#64748B] mb-1.5 inline-flex items-center gap-1">
                      <FileCheck2 className="w-3.5 h-3.5 text-[#16A34A]" />
                      Vehicle Documentation
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {docLabels.map((doc) => {
                        const ok = veh.docs[doc.key];
                        return (
                          <button
                            key={doc.key}
                            type="button"
                            disabled={!canManageDocs}
                            onClick={() => toggleVehicleDoc(veh.id, doc.key)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border ${
                              ok
                                ? 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]'
                                : 'bg-[#FEE2E2] text-[#991B1B] border-[#FECACA]'
                            } ${canManageDocs ? 'cursor-pointer' : 'cursor-default'}`}
                          >
                            {ok ? (
                              <CheckSquare className="w-3 h-3" />
                            ) : (
                              <Square className="w-3 h-3" />
                            )}
                            {doc.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Pre-Release Contract & Handover Checklist */}
                  {linkedSale && (
                    <div className="pt-3 border-t border-[#E2E8F0] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5 text-[#16A34A]" />
                          Pre-Pickup Sale Contract &amp; Handover
                        </p>
                        <button
                          type="button"
                          onClick={() => setContractModalSale(linkedSale)}
                          className="text-[11px] font-semibold text-[#15803D] hover:underline cursor-pointer"
                        >
                          View / Print Contract
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {contractItems.map((item) => {
                          const checked = Boolean(contract?.[item.key]);
                          return (
                            <button
                              key={item.key}
                              type="button"
                              disabled={!canManageDocs}
                              onClick={() =>
                                updateSaleContract(linkedSale.id, {
                                  [item.key]: !checked,
                                })
                              }
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border ${
                                checked
                                  ? 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]'
                                  : 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]'
                              } ${canManageDocs ? 'cursor-pointer' : 'cursor-default opacity-90'}`}
                            >
                              {checked ? (
                                <CheckSquare className="w-3 h-3" />
                              ) : (
                                <Square className="w-3 h-3" />
                              )}
                              {item.label}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-[11px]">
                        <span className="text-[#475569] truncate">
                          Signed File:{' '}
                          <strong className="text-[#0F172A]">
                            {contract?.contractFileName || 'No file attached yet'}
                          </strong>
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {linkedSale.contractFileDataUrl && (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  const url = await resolveDocumentUrl(linkedSale.contractFileDataUrl);
                                  if (url) window.open(url, '_blank', 'noopener,noreferrer');
                                }}
                                title="Open signed contract"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] text-[#0F172A] font-semibold cursor-pointer"
                              >
                                <ExternalLink className="w-3 h-3" />
                                View
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void downloadStoredDocument(
                                    linkedSale.contractFileDataUrl,
                                    contract?.contractFileName || `contract-${veh.regNumber}.pdf`
                                  )
                                }
                                title="Download signed contract"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] text-[#0F172A] font-semibold cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                              </button>
                            </>
                          )}
                          {canManageDocs && (
                            <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] font-semibold cursor-pointer shrink-0">
                              <Upload className="w-3 h-3" />
                              {contract?.contractFileName ? 'Replace File' : 'Upload Contract'}
                              <input
                                type="file"
                                accept=".pdf,.png,.jpg,.jpeg"
                                onChange={(e) => handleAttachContractFile(linkedSale.id, e)}
                                className="hidden"
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Key Handover Modal */}
      {keyModalVehicle && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/30 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-[#E2E8F0] rounded-2xl p-6">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Key Handover — {keyModalVehicle.regNumber}
              </h2>
              <button
                type="button"
                onClick={() => setKeyModalVehicle(null)}
                className="p-1 text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#475569] mb-4">
              {keyModalVehicle.makeModel} ({keyModalVehicle.year})
            </p>
            <form onSubmit={handleSaveKeyHandoff} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Assign Key To
                </label>
                <select
                  value={selectedKeyHolder}
                  onChange={(e) => setSelectedKeyHolder(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-sm focus:outline-none"
                >
                  <option value="VAULT">Return to Office Key Vault</option>
                  {activeStaff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setKeyModalVehicle(null)}
                  className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
                >
                  Update Key Log
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Vehicle Modal */}
      {addCarModal && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/30 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-[#E2E8F0] rounded-2xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-[#0F172A]">
                Add Vehicle to Showroom Stock
              </h2>
              <button
                type="button"
                onClick={() => setAddCarModal(false)}
                className="p-1 text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddVehicle} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Make &amp; Model
                  </label>
                  <input
                    type="text"
                    value={makeModel}
                    onChange={(e) => setMakeModel(e.target.value)}
                    placeholder="e.g. Toyota Vanguard 240S"
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Year
                  </label>
                  <input
                    type="number"
                    value={year}
                    onChange={(e) => setYear(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Plate Number
                  </label>
                  <input
                    type="text"
                    value={regNumber}
                    onChange={(e) => setRegNumber(e.target.value)}
                    placeholder="T 512 EGH"
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs uppercase focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Chassis Number
                  </label>
                  <input
                    type="text"
                    value={chassisNo}
                    onChange={(e) => setChassisNo(e.target.value)}
                    placeholder="ACA33-018291"
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs uppercase focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Color
                  </label>
                  <input
                    type="text"
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Mileage (km)
                  </label>
                  <input
                    type="number"
                    value={mileageKm}
                    onChange={(e) => setMileageKm(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                  />
                </div>
                {offices.length > 1 && (
                  <div>
                    <label className="block text-xs font-semibold text-[#334155] mb-1">
                      Office Yard
                    </label>
                    <select
                      value={officeId}
                      onChange={(e) => setOfficeId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                    >
                      {offices.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {canSeeCost && (
                  <div>
                    <label className="block text-xs font-semibold text-[#334155] mb-1">
                      Secret Buying Cost (TZS)
                    </label>
                    <input
                      type="number"
                      value={buyingPriceTzs}
                      onChange={(e) => setBuyingPriceTzs(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                    />
                  </div>
                )}
                <div className={canSeeCost ? '' : 'col-span-2'}>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Selling Price (TZS)
                  </label>
                  <input
                    type="number"
                    value={sellingPriceTzs}
                    onChange={(e) => setSellingPriceTzs(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#334155]">
                  Vehicle Photo (Optional)
                </label>
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] hover:bg-[#DCFCE7] text-[#14532D] text-xs font-semibold cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    {newPhotoDataUrl ? 'Change Photo' : 'Upload Vehicle Photo'}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={async (e: ChangeEvent<HTMLInputElement>) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        try {
                          const result = await compressAndStoreDocument(file, {
                            fileName: file.name,
                            maxDimension: 1280,
                            targetMaxBytes: 180 * 1024,
                          });
                          setNewPhotoDataUrl(result.ref);
                        } catch (err) {
                          logError('VehiclesKeys', 'New vehicle photo upload failed', err);
                          notify({
                            title: 'Photo Upload Failed',
                            message: err instanceof Error ? err.message : 'Invalid photo file.',
                            tone: 'danger',
                          });
                        }
                      }}
                      className="hidden"
                    />
                  </label>
                  {newPhotoDataUrl && (
                    <VaultImage
                      src={newPhotoDataUrl}
                      alt="Vehicle preview"
                      className="w-16 h-12 rounded-lg object-cover border border-[#E2E8F0]"
                    />
                  )}
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAddCarModal(false)}
                  className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
                >
                  Save Vehicle
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* View / Print Sale Contract Modal */}
      {contractModalSale && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/30 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-[#E2E8F0] rounded-2xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-bold text-[#0F172A]">
                  Vehicle Sale &amp; Handover Contract
                </h2>
                <p className="text-xs text-[#64748B]">
                  Bingwa Magari Used • Magomeni, Dar es Salaam
                </p>
              </div>
              <button
                type="button"
                onClick={() => setContractModalSale(null)}
                className="no-print p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-4">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="text-[11px] text-[#64748B]">Vehicle</p>
                  <p className="font-semibold text-[#0F172A]">
                    {contractModalSale.vehicleLabel}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Plate Number</p>
                  <p className="font-semibold text-[#0F172A]">
                    {contractModalSale.regNumber}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Buyer Name</p>
                  <p className="font-semibold text-[#0F172A]">
                    {contractModalSale.customerName}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Buyer Phone &amp; NIDA</p>
                  <p className="font-medium text-[#0F172A]">
                    {contractModalSale.customerPhone} • {contractModalSale.customerNida}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Payment Plan</p>
                  <p className="font-semibold text-[#0F172A]">
                    {contractModalSale.paymentType}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Agreed Price</p>
                  <p className="font-semibold text-[#14532D] tabular-nums">
                    {formatTzs(contractModalSale.totalPriceTzs)}
                  </p>
                </div>
              </div>

              {contractModalSale.guarantorName && (
                <div className="pt-2 border-t border-[#E2E8F0]">
                  <p className="text-[11px] text-[#64748B]">Guarantor Details</p>
                  <p className="font-medium text-[#0F172A]">
                    {contractModalSale.guarantorName} ({contractModalSale.guarantorPhone})
                  </p>
                </div>
              )}

              <div className="pt-2 border-t border-[#E2E8F0]">
                <p className="text-[11px] text-[#64748B]">Card Custody &amp; Contract File</p>
                <p className="font-medium text-[#0F172A]">
                  {contractModalSale.cardHeldStatus} • File:{' '}
                  {contractModalSale.contract?.contractFileName || 'Recorded digitally'}
                </p>
                {contractModalSale.contract?.contractNotes && (
                  <p className="text-[11px] text-[#475569] mt-1">
                    {contractModalSale.contract.contractNotes}
                  </p>
                )}
              </div>

              {/* Formal Kuandikishiana Signature Lines */}
              <div className="pt-3 mt-3 border-t border-[#E2E8F0] grid grid-cols-2 gap-4">
                <div>
                  <p className="text-[10px] font-semibold text-[#64748B] uppercase">
                    Seller (Bingwa Magari Used)
                  </p>
                  <div className="mt-5 border-b border-[#94A3B8]" />
                  <p className="text-[10px] text-[#64748B] mt-1">
                    Authorized Signature &amp; Stamp
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-[#64748B] uppercase">
                    Buyer ({contractModalSale.customerName})
                  </p>
                  <div className="mt-5 border-b border-[#94A3B8]" />
                  <p className="text-[10px] text-[#64748B] mt-1">
                    Buyer Signature &amp; Date ({contractModalSale.createdAtDate})
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-[#64748B] uppercase">
                    Witness / Guarantor ({contractModalSale.guarantorName || 'Witness'})
                  </p>
                  <div className="mt-5 border-b border-[#94A3B8]" />
                  <p className="text-[10px] text-[#64748B] mt-1">
                    Witness Signature &amp; Phone
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-[#64748B] uppercase">
                    Handover Verification
                  </p>
                  <div className="mt-5 border-b border-[#94A3B8]" />
                  <p className="text-[10px] text-[#64748B] mt-1">
                    Vehicle &amp; Keys Received in Good Order
                  </p>
                </div>
              </div>
            </div>

            <div className="no-print mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setContractModalSale(null)}
                className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Contract Summary
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Vehicle Specs & Listing Modal (IT / Secretary / Boss — no buying cost shown) */}
      {editVehicle && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/40">
          <div className="w-full max-w-lg bg-white border border-[#E2E8F0] rounded-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-bold text-[#0F172A]">
                  Edit Vehicle Specs &amp; Listing
                </h2>
                <p className="text-xs text-[#64748B]">
                  Update catalog specifications, mileage, branch, or selling price.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditVehicle(null)}
                className="p-1.5 rounded-lg hover:bg-[#F8FAFC] cursor-pointer"
              >
                <X className="w-4 h-4 text-[#64748B]" />
              </button>
            </div>

            <form onSubmit={handleSaveEditSpecs} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Make &amp; Model
                  </label>
                  <input
                    type="text"
                    value={editMakeModel}
                    onChange={(e) => setEditMakeModel(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Year
                  </label>
                  <input
                    type="number"
                    value={editYear}
                    onChange={(e) => setEditYear(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Registration Plate
                  </label>
                  <input
                    type="text"
                    value={editRegNumber}
                    onChange={(e) => setEditRegNumber(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Chassis No.
                  </label>
                  <input
                    type="text"
                    value={editChassisNo}
                    onChange={(e) => setEditChassisNo(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Engine No.
                  </label>
                  <input
                    type="text"
                    value={editEngineNumber}
                    onChange={(e) => setEditEngineNumber(e.target.value)}
                    placeholder="e.g. 2AR-FE-184920"
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Fuel Type
                  </label>
                  <select
                    value={editFuelType}
                    onChange={(e) =>
                      setEditFuelType(e.target.value as NonNullable<Vehicle['fuelType']>)
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                  >
                    <option value="Petrol">Petrol</option>
                    <option value="Diesel">Diesel</option>
                    <option value="Hybrid">Hybrid</option>
                    <option value="Electric">Electric</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Transmission
                  </label>
                  <select
                    value={editTransmission}
                    onChange={(e) =>
                      setEditTransmission(
                        e.target.value as NonNullable<Vehicle['transmission']>
                      )
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                  >
                    <option value="Automatic">Automatic</option>
                    <option value="Manual">Manual</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Color
                  </label>
                  <input
                    type="text"
                    value={editColor}
                    onChange={(e) => setEditColor(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Mileage (km)
                  </label>
                  <input
                    type="number"
                    value={editMileageKm}
                    onChange={(e) => setEditMileageKm(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                  />
                </div>
                {offices.length > 1 && (
                  <div>
                    <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                      Yard
                    </label>
                    <select
                      value={editOfficeId}
                      onChange={(e) => setEditOfficeId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                    >
                      {offices.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Selling Price (TZS)
                  </label>
                  <input
                    type="number"
                    value={editSellingPriceTzs}
                    onChange={(e) => setEditSellingPriceTzs(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditVehicle(null)}
                  className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
                >
                  Save Specs
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal: Tanzania Local Vehicle Buy-In (Anti-Theft Legal Verification) */}
      {localBuyModal && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#F1F5F9] pb-3">
              <div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#15803D] bg-[#DCFCE7] px-2.5 py-0.5 rounded-full mb-1">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Vehicle Ownership &amp; Registration Verification
                </span>
                <h2 className="text-base font-bold text-[#0F172A]">
                  Buy Local Car from Individual
                </h2>
                <p className="text-xs text-[#64748B]">
                  All 7 legal checks must pass before purchasing an individual&apos;s vehicle for
                  resale.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLocalBuyModal(false)}
                className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F5F9]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Live Risk Indicator */}
            <div
              className={`p-3 rounded-xl border flex items-center justify-between ${
                lbAllSafe
                  ? 'bg-[#F0FDF4] border-[#4ADE80] text-[#052E16]'
                  : 'bg-[#FEF2F2] border-[#FCA5A5] text-[#991B1B]'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-bold">
                {lbAllSafe ? (
                  <ShieldCheck className="w-4 h-4 text-[#16A34A]" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-[#DC2626]" />
                )}
                <span>
                  {lbAllSafe
                    ? 'VERIFIED — All 7/7 Ownership Checks Complete'
                    : `INCOMPLETE — Only ${lbVerifiedCount}/7 Checks Verified`}
                </span>
              </div>
              <span className="text-xs font-bold">{lbVerifiedCount}/7</span>
            </div>

            <form onSubmit={handleSaveLocalBuy} className="space-y-4">
              {/* Vehicle Specs */}
              <div className="space-y-2.5">
                <p className="text-xs font-bold text-[#0F172A]">1. Vehicle Identification Details</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    required
                    type="text"
                    value={lbMakeModel}
                    onChange={(e) => setLbMakeModel(e.target.value)}
                    placeholder="Make & Model (e.g. Toyota IST)*"
                    className="px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                  />
                  <input
                    required
                    type="text"
                    value={lbRegNumber}
                    onChange={(e) => setLbRegNumber(e.target.value)}
                    placeholder="Plate No (e.g. T 812 DKY)*"
                    className="px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs uppercase"
                  />
                  <input
                    required
                    type="number"
                    value={lbYear}
                    onChange={(e) => setLbYear(Number(e.target.value))}
                    placeholder="Year*"
                    className="px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                  />
                  <input
                    required
                    type="text"
                    value={lbChassisNo}
                    onChange={(e) => setLbChassisNo(e.target.value)}
                    placeholder="Physical Chassis / VIN No*"
                    className="px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs uppercase"
                  />
                  <input
                    required
                    type="text"
                    value={lbEngineNo}
                    onChange={(e) => setLbEngineNo(e.target.value)}
                    placeholder="Physical Engine Number*"
                    className="px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs uppercase"
                  />
                  <input
                    type="text"
                    value={lbColor}
                    onChange={(e) => setLbColor(e.target.value)}
                    placeholder="Color"
                    className="px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                  />
                  <input
                    type="number"
                    value={lbMileageKm}
                    onChange={(e) => setLbMileageKm(Number(e.target.value))}
                    placeholder="Mileage (km)"
                    className="px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                  />
                  <input
                    required
                    type="number"
                    value={lbBuyingPrice}
                    onChange={(e) => setLbBuyingPrice(Number(e.target.value))}
                    placeholder="Buying Price (TZS)*"
                    className="px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                  />
                  <input
                    required
                    type="number"
                    value={lbSellingPrice}
                    onChange={(e) => setLbSellingPrice(Number(e.target.value))}
                    placeholder="Resale Price (TZS)*"
                    className="px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                  />
                </div>
                {offices.length > 1 && (
                  <select
                    value={lbOfficeId}
                    onChange={(e) => setLbOfficeId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                  >
                    {offices.map((o) => (
                      <option key={o.id} value={o.id}>
                        Yard: {o.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Seller KYC & 2 Witnesses */}
              <div className="space-y-2.5 p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                <p className="text-xs font-bold text-[#0F172A]">
                  2. Seller Identity (NIDA &amp; TIN) + Two Legal Witnesses
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    required
                    type="text"
                    value={lbSellerName}
                    onChange={(e) => setLbSellerName(e.target.value)}
                    placeholder="Seller Full Legal Name (Matches Reg Card)*"
                    className="px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                  <input
                    required
                    type="text"
                    value={lbSellerPhone}
                    onChange={(e) => setLbSellerPhone(e.target.value)}
                    placeholder="Seller Phone (+255...)*"
                    className="px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                  <NidaInput
                    required
                    value={lbSellerNida}
                    onChange={setLbSellerNida}
                    placeholder="Seller NIDA (20 digits)*"
                    label="Seller NIDA Number"
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={11}
                    value={lbSellerTin}
                    onChange={(e) => setLbSellerTin(formatTinInput(e.target.value))}
                    placeholder="Seller TRA TIN (9 digits, Optional)"
                    className="px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-mono"
                  />
                  <input
                    required
                    type="text"
                    value={lbSellerAddress}
                    onChange={(e) => setLbSellerAddress(e.target.value)}
                    placeholder="Physical Address (Mtaa / Ward / District)*"
                    className="sm:col-span-2 px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                  <input
                    required
                    type="text"
                    value={lbWitness1Name}
                    onChange={(e) => setLbWitness1Name(e.target.value)}
                    placeholder="Witness 1 Full Name*"
                    className="px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                  <input
                    required
                    type="text"
                    value={lbWitness1Phone}
                    onChange={(e) => setLbWitness1Phone(e.target.value)}
                    placeholder="Witness 1 Phone & NIDA*"
                    className="px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                  <input
                    type="text"
                    value={lbWitness2Name}
                    onChange={(e) => setLbWitness2Name(e.target.value)}
                    placeholder="Witness 2 Full Name (Recommended)"
                    className="px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                  <input
                    type="text"
                    value={lbWitness2Phone}
                    onChange={(e) => setLbWitness2Phone(e.target.value)}
                    placeholder="Witness 2 Phone"
                    className="px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                </div>
              </div>

              {/* 7 Mandatory TZ Anti-Theft Checks */}
              <div className="space-y-2 p-3.5 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0]">
                <p className="text-xs font-bold text-[#052E16]">
                  3. Mandatory Ownership &amp; Vehicle Verification Checklist (7/7 Required)
                </p>
                {(
                  [
                    [
                      'originalRegCardVerified',
                      'Original TRA Registration Card verified and matches Seller NIDA',
                    ],
                    [
                      'traOwnershipChecked',
                      'TRA Motor Vehicle Portal verified (no tax arrears, valid ownership)',
                    ],
                    [
                      'policeInterpolClearance',
                      'Police / Interpol clearance reference verified',
                    ],
                    [
                      'chassisEnginePhysicalMatch',
                      'Physical Chassis (VIN) & Engine Numbers match TRA Card',
                    ],
                    [
                      'bankLoanLienFreeChecked',
                      'Lien / Encumbrance Check done (no Bank / Microfinance / SACCOS hold)',
                    ],
                    [
                      'localGovtLetterVerified',
                      'Local Government Chairman introduction/sale confirmation letter attached',
                    ],
                    [
                      'signedAgreementVerified',
                      'Signed Sale Agreement (Mkataba wa Mauziano) & TRA Transfer Form signed with Witnesses',
                    ],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-start gap-2.5 text-xs text-[#0F172A] bg-white px-3 py-2 rounded-lg border border-[#DCFCE7] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={lbChecks[key]}
                      onChange={(e) =>
                        setLbChecks((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                      className="mt-0.5 accent-[#16A34A]"
                    />
                    <span>{label}</span>
                  </label>
                ))}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                      Police / Interpol Clearance Ref No
                    </label>
                    <input
                      type="text"
                      value={lbPoliceRef}
                      onChange={(e) => setLbPoliceRef(e.target.value)}
                      placeholder="e.g. TZ-POL-CLR-2026-441"
                      className="w-full px-3 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                      Upload Seller NIDA Copy
                    </label>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        try {
                          const stored = await compressAndStoreDocument(f, { fileName: f.name });
                          setLbSellerIdFile(f.name);
                          setLbSellerIdFileDataUrl(stored.ref);
                        } catch (err) {
                          logError('LocalPurchase', 'Seller NIDA upload failed', err);
                          notify({
                            title: 'Upload Failed',
                            message: err instanceof Error ? err.message : 'Invalid file.',
                            tone: 'danger',
                          });
                        }
                      }}
                      className="w-full text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                      Upload Original TRA Reg Card Copy
                    </label>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        try {
                          const stored = await compressAndStoreDocument(f, { fileName: f.name });
                          setLbRegCardFile(f.name);
                          setLbRegCardFileDataUrl(stored.ref);
                        } catch (err) {
                          logError('LocalPurchase', 'TRA Reg Card upload failed', err);
                          notify({
                            title: 'Upload Failed',
                            message: err instanceof Error ? err.message : 'Invalid file.',
                            tone: 'danger',
                          });
                        }
                      }}
                      className="w-full text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                      Upload Signed Purchase Agreement
                    </label>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        try {
                          const stored = await compressAndStoreDocument(f, { fileName: f.name });
                          setLbAgreementFile(f.name);
                          setLbAgreementFileDataUrl(stored.ref);
                        } catch (err) {
                          logError('LocalPurchase', 'Purchase agreement upload failed', err);
                          notify({
                            title: 'Upload Failed',
                            message: err instanceof Error ? err.message : 'Invalid file.',
                            tone: 'danger',
                          });
                        }
                      }}
                      className="w-full text-[11px]"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLocalBuyModal(false)}
                  className="px-4 py-2 rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#475569]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`px-4 py-2 rounded-xl text-xs font-bold ${
                    lbAllSafe
                      ? 'bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16]'
                      : 'bg-[#E2E8F0] text-[#64748B]'
                  }`}
                >
                  Verify &amp; Add Local Car to Showroom Stock
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: View / Print Tanzania Local Buy-In Legal Dossier */}
      {inspectLegalVehicle?.localPurchaseVerification && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-start justify-between border-b border-[#F1F5F9] pb-3">
              <div>
                <h2 className="text-base font-bold text-[#0F172A]">
                  Vehicle Ownership &amp; Purchase File
                </h2>
                <p className="text-xs text-[#64748B]">
                  {inspectLegalVehicle.makeModel} ({inspectLegalVehicle.year}) •{' '}
                  {inspectLegalVehicle.regNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectLegalVehicle(null)}
                className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F5F9]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {(() => {
              const v = inspectLegalVehicle.localPurchaseVerification!;
              return (
                <div className="space-y-3 text-xs">
                  <div className="p-3 rounded-xl bg-[#F0FDF4] border border-[#86EFAC] text-[#052E16] font-bold flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#16A34A]" />
                    Ownership Checks Verified • Police Ref: {v.policeClearanceRef || 'Cleared'}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 bg-[#F8FAFC] p-3 rounded-xl border border-[#E2E8F0]">
                    <div>
                      <p className="text-[#64748B]">Seller Name</p>
                      <p className="font-bold text-[#0F172A]">{v.sellerFullName}</p>
                    </div>
                    <div>
                      <p className="text-[#64748B]">Seller NIDA</p>
                      <p className="font-bold text-[#0F172A]">{v.sellerNida}</p>
                    </div>
                    <div>
                      <p className="text-[#64748B]">Seller Phone / TIN</p>
                      <p className="font-semibold text-[#0F172A]">
                        {v.sellerPhone} {v.sellerTin ? `• TIN ${v.sellerTin}` : ''}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#64748B]">Physical Address</p>
                      <p className="font-semibold text-[#0F172A]">{v.sellerAddress}</p>
                    </div>
                    <div>
                      <p className="text-[#64748B]">Witness 1</p>
                      <p className="font-semibold text-[#0F172A]">
                        {v.witness1Name} ({v.witness1Phone})
                      </p>
                    </div>
                    <div>
                      <p className="text-[#64748B]">Witness 2</p>
                      <p className="font-semibold text-[#0F172A]">
                        {v.witness2Name ? `${v.witness2Name} (${v.witness2Phone || ''})` : '—'}
                      </p>
                    </div>
                  </div>
                  <div className="space-y-1 text-[11px]">
                    <p className="font-bold text-[#0F172A]">7 Verification Checks:</p>
                    <p className={v.originalRegCardVerified ? 'text-[#15803D]' : 'text-[#B45309]'}>
                      {v.originalRegCardVerified ? '✓' : '•'} Original TRA Registration Card Verified
                    </p>
                    <p className={v.traOwnershipChecked ? 'text-[#15803D]' : 'text-[#B45309]'}>
                      {v.traOwnershipChecked ? '✓' : '•'} TRA Ownership Portal Cleared
                    </p>
                    <p className={v.policeInterpolClearance ? 'text-[#15803D]' : 'text-[#B45309]'}>
                      {v.policeInterpolClearance ? '✓' : '•'} Police / Interpol Clearance Verified
                    </p>
                    <p className={v.chassisEnginePhysicalMatch ? 'text-[#15803D]' : 'text-[#B45309]'}>
                      {v.chassisEnginePhysicalMatch ? '✓' : '•'} Physical Chassis &amp; Engine Number Matched
                    </p>
                    <p className={v.bankLoanLienFreeChecked ? 'text-[#15803D]' : 'text-[#B45309]'}>
                      {v.bankLoanLienFreeChecked ? '✓' : '•'} Bank / Microfinance Lien-Free Verified
                    </p>
                    <p className={v.localGovtLetterVerified ? 'text-[#15803D]' : 'text-[#B45309]'}>
                      {v.localGovtLetterVerified ? '✓' : '•'} Local Government Confirmation Letter Filed
                    </p>
                    <p className={v.signedAgreementVerified ? 'text-[#15803D]' : 'text-[#B45309]'}>
                      {v.signedAgreementVerified ? '✓' : '•'} Signed Sale Agreement &amp; TRA Transfer Filed
                    </p>
                  </div>

                  {/* Archived Legal Documents (View & Monochrome Download) */}
                  {(v.regCardFileName || v.sellerIdFileName || v.agreementFileName || v.policeFileName) && (
                    <div className="space-y-1.5 pt-2 border-t border-[#F1F5F9]">
                      <p className="text-[11px] font-bold text-[#0F172A]">
                        Archived Ownership &amp; Vehicle Documents:
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {(
                          [
                            { label: 'TRA Reg Card', name: v.regCardFileName, ref: v.regCardFileDataUrl },
                            { label: 'Seller NIDA', name: v.sellerIdFileName, ref: v.sellerIdFileDataUrl },
                            { label: 'Purchase Contract', name: v.agreementFileName, ref: v.agreementFileDataUrl },
                            { label: 'Police / Mtaa Letter', name: v.policeFileName, ref: v.policeFileDataUrl },
                          ] as const
                        )
                          .filter((d) => Boolean(d.name))
                          .map((d) => (
                            <div
                              key={d.label}
                              className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]"
                            >
                              <div className="min-w-0">
                                <p className="text-[11px] font-bold text-[#0F172A]">{d.label}</p>
                                <p className="text-[10px] text-[#64748B] truncate">{d.name}</p>
                              </div>
                              {d.ref && (
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const url = await resolveDocumentUrl(d.ref);
                                      if (url) window.open(url, '_blank', 'noopener,noreferrer');
                                    }}
                                    title="Open document"
                                    className="p-1.5 rounded-md bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] text-[#0F172A] cursor-pointer"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void downloadStoredDocument(d.ref, d.name || d.label)}
                                    title="Download document"
                                    className="p-1.5 rounded-md bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] text-[#0F172A] cursor-pointer"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-2 border-t border-[#F1F5F9]">
                    <span className="text-[11px] text-[#64748B]">
                      Verified by {v.verifiedByStaffName || 'Bingwa Management'}
                      {v.verifiedDate ? ` on ${formatReadableDate(v.verifiedDate)}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F172A] text-white text-xs font-semibold"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print Dossier
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Move Vehicle to Recycle Bin Confirmation Modal */}
      {deleteVehicleTarget && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/30 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0F172A]">
                Move Vehicle to Recycle Bin
              </h2>
              <button
                type="button"
                onClick={() => setDeleteVehicleTarget(null)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#475569]">
              <strong>
                {deleteVehicleTarget.makeModel} ({deleteVehicleTarget.year}) —{' '}
                {deleteVehicleTarget.regNumber}
              </strong>{' '}
              will be moved to the Recycle Bin. It can be restored later from Audit &amp; Recycle Bin.
            </p>
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">
                Reason for Removal *
              </label>
              <input
                type="text"
                value={deleteVehicleReason}
                onChange={(e) => setDeleteVehicleReason(e.target.value)}
                placeholder="e.g. Duplicate entry or owner withdrew car"
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteVehicleTarget(null)}
                className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!deleteVehicleReason.trim()) {
                    notify({
                      title: 'Reason Required',
                      message: 'Enter a short reason before moving the vehicle to Recycle Bin.',
                      tone: 'warning',
                    });
                    return;
                  }
                  softDeleteRecord({
                    recordType: 'Vehicle',
                    recordId: deleteVehicleTarget.id,
                    reason: deleteVehicleReason.trim(),
                  });
                  setDeleteVehicleTarget(null);
                  setDeleteVehicleReason('');
                }}
                className="px-4 py-2 rounded-xl bg-[#FEE2E2] border border-[#FECACA] hover:bg-[#FECACA] text-[#991B1B] text-xs font-semibold cursor-pointer"
              >
                Move to Recycle Bin
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
