/**
 * Batch 5 — visible marker for legal facts only the owner can supply (legal
 * entity, address, jurisdiction, transfer mechanism…). Never replaced by
 * invented text. Launch gate: zero placeholders (see B5 activation checklist;
 * counted by src/lib/__tests__/b5-legal.test.tsx).
 */
export default function OwnerPlaceholder({ name }: { name: string }) {
  return (
    <mark
      data-owner-placeholder={name}
      className="rounded bg-gr-warn/15 px-1 text-gr-warn"
    >
      [to be confirmed by GoalRadar: {name}]
    </mark>
  );
}
