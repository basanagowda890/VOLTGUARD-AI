import React, { useState } from 'react';
import { CheckCircle2, MapPin, UploadCloud } from 'lucide-react';
import { toast } from 'sonner';
import { Modal } from '@/components/common/Modal';
import { FileUploader } from '@/components/common/FileUploader';
import { ConsumerProfile, GeographicConsumerRecord } from '@/types';
import { parseCsvPreview } from '@/utils/csv';

interface LocationMappingModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingConsumers: ConsumerProfile[];
  onApplyMappedLocations: (
    records: GeographicConsumerRecord[],
    summary: { matchedCount: number; skippedInvalid: number; totalRows: number },
  ) => void;
}

export const LocationMappingModal: React.FC<LocationMappingModalProps> = ({
  isOpen,
  onClose,
  existingConsumers,
  onApplyMappedLocations,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);

  const handleSelectFile = (f: File) => {
    setError(null);
    if (!f.name.toLowerCase().endsWith('.csv') && f.type !== 'text/csv') {
      setError('Please select a valid .csv location mapping file.');
      return;
    }
    setFile(f);
  };

  const handleProcessCsv = async () => {
    if (!file) {
      setError('Select a CSV file first.');
      return;
    }

    setParsing(true);
    try {
      const text = await file.text();
      const parsed = parseCsvPreview(text, 2000);
      if (parsed.rowCount === 0) {
        setError('CSV file contains no rows.');
        setParsing(false);
        return;
      }

      const lowerHeaders = parsed.headers.map((h) => h.toLowerCase());
      const idCol =
        parsed.headers[
          lowerHeaders.findIndex((h) => h === 'consumer_id' || h === 'cons_no')
        ];
      const latCol =
        parsed.headers[
          lowerHeaders.findIndex((h) => h === 'latitude' || h === 'lat')
        ];
      const lngCol =
        parsed.headers[
          lowerHeaders.findIndex((h) => h === 'longitude' || h === 'lng' || h === 'lon')
        ];
      const areaCol =
        parsed.headers[
          lowerHeaders.findIndex((h) => h === 'area' || h === 'neighbourhood' || h === 'zone')
        ];
      const feederCol =
        parsed.headers[
          lowerHeaders.findIndex((h) => h === 'feeder_id' || h === 'feeder')
        ];

      if (!idCol || !latCol || !lngCol) {
        setError(
          'Missing required columns. CSV must include consumer_id (or CONS_NO), latitude, and longitude.',
        );
        setParsing(false);
        return;
      }

      const consumerLookup = new Map(existingConsumers.map((c) => [c.consumerId, c]));
      const mapped: GeographicConsumerRecord[] = [];
      let skippedInvalid = 0;

      parsed.rows.forEach((row) => {
        const cid = String(row[idCol] ?? '').trim();
        const lat = Number(row[latCol]);
        const lng = Number(row[lngCol]);

        const validLat = !Number.isNaN(lat) && lat >= -90 && lat <= 90;
        const validLng = !Number.isNaN(lng) && lng >= -180 && lng <= 180;
        if (!cid || !validLat || !validLng) {
          skippedInvalid += 1;
          return;
        }

        const matched = consumerLookup.get(cid);
        mapped.push({
          consumer_id: cid,
          latitude: lat,
          longitude: lng,
          area: (areaCol && row[areaCol]) || matched?.accountZone || 'Unassigned Zone',
          feeder_id: (feederCol && row[feederCol]) || 'FDR-UPLOADED',
          classification: matched?.classification ?? 'Normal',
          risk_score: matched?.riskScore ?? null,
          risk_level: matched?.riskLevel ?? 'Low',
          cluster_id: null,
          dbscan_cluster_id: null,
          avg_consumption: matched?.avgDailyKwh ?? 0,
          latest_detection_result: matched
            ? `Matched consumer record (${matched.classification})`
            : 'Coordinates imported — awaiting consumption match',
          detection_status: matched?.detectionHistory[0]?.status ?? 'Pending',
          isDemo: false,
        });
      });

      if (mapped.length === 0) {
        setError(
          'No valid latitude (-90..90) and longitude (-180..180) rows found in CSV.',
        );
        setParsing(false);
        return;
      }

      onApplyMappedLocations(mapped, {
        matchedCount: mapped.filter((m) => consumerLookup.has(m.consumer_id)).length,
        skippedInvalid,
        totalRows: parsed.rowCount,
      });

      toast.success(
        `Loaded ${mapped.length} valid coordinates (${mapped.filter((m) => consumerLookup.has(m.consumer_id)).length} matched to consumers)`,
      );
      setFile(null);
      onClose();
    } catch {
      setError('Could not read location CSV file.');
    } finally {
      setParsing(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Upload Consumer-Location Mapping CSV"
      description="Match consumer_id or CONS_NO records to validated latitude & longitude coordinates."
      size="md"
      footer={
        <>
          <button type="button" onClick={onClose} className="vg-btn-secondary">
            Cancel
          </button>
          <button
            type="button"
            onClick={handleProcessCsv}
            disabled={!file || parsing}
            className="vg-btn-primary"
          >
            <UploadCloud className="h-4 w-4" />
            {parsing ? 'Validating Coordinates...' : 'Validate & Map Locations'}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        <div className="rounded-xl border border-slate-800 bg-[#0B1322] p-3.5 space-y-1.5">
          <p className="flex items-center gap-1.5 font-semibold text-slate-100">
            <MapPin className="h-3.5 w-3.5 text-cyan-400" />
            Expected CSV Columns
          </p>
          <p className="font-mono text-[11px] text-cyan-300">
            consumer_id, latitude, longitude, area, feeder_id
          </p>
          <p className="text-[11px] text-slate-400">
            Latitude must be between -90 and 90; longitude between -180 and 180.
          </p>
        </div>

        <FileUploader
          selectedFile={file}
          onFileSelected={handleSelectFile}
          onClear={() => {
            setFile(null);
            setError(null);
          }}
          error={error}
        />

        <div className="flex items-start gap-2 text-[11px] text-slate-400">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span>
            Records are matched locally against consumer IDs in your active workspace and prepared
            for FastAPI persistence.
          </span>
        </div>
      </div>
    </Modal>
  );
};
