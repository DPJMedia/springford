"use client";
import Image from "next/image";
import { thumbnailUrl } from "@/lib/meeting-recaps/shared";
export function RecapFields({
  town,
  date,
  onTownChange,
  onDateChange,
}: {
  town: string;
  date: string;
  onTownChange: (value: string) => void;
  onDateChange: (value: string) => void;
}) {
  return (
    <section className="mt-5 rounded-xl border border-teal-700/50 bg-teal-950/30 p-5">
      <h3 className="font-semibold text-teal-200">Meeting Recap details</h3>
      <p className="mt-2 text-sm text-slate-300">
        This section uses the recap allowance and subscription. Other selected
        sections display the same recap with the same access rules. The featured
        thumbnail is generated automatically.
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="text-sm">
          Meeting town
          <input
            required
            value={town}
            maxLength={80}
            onChange={(e) => onTownChange(e.target.value)}
            placeholder="Spring City"
            className="mt-2 block w-full rounded border border-slate-600 bg-slate-900 p-3 text-white"
          />
        </label>
        <label className="text-sm">
          Meeting date
          <input
            required
            type="date"
            value={date}
            onChange={(e) => onDateChange(e.target.value)}
            className="mt-2 block w-full rounded border border-slate-600 bg-slate-900 p-3 text-white"
          />
        </label>
      </div>
      {town && date && (
        <Image
          width={1600}
          height={900}
          unoptimized
          src={thumbnailUrl(town, date)}
          alt={`${town} Meeting Recap thumbnail`}
          className="mt-5 w-full max-w-md rounded-lg"
        />
      )}
      <p className="mt-3 text-xs text-slate-300">
        The standard AI assistance disclaimer and correction link appear
        automatically.
      </p>
    </section>
  );
}
