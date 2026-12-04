/**
 * Keep source bytes stable when the editor serializer rewrites unchanged Markdown.
 * If the current serialized text equals the serializer baseline, keep the original source.
 */
export function preferOriginalWhenRoundTripUnchanged(
  serialized,
  baselineSerialized,
  baselineSource
) {
  if (serialized === baselineSerialized) {
    return baselineSource;
  }
  return serialized;
}
