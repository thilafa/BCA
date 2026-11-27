import { z } from 'zod'
import type { RawRead } from '../../core/reader/types'

/** One field as the model reports it: the text exactly as printed (null when it cannot be read) and how sure it is. */
const Field = z.object({ text: z.string().nullable(), confidence: z.number() })

/** The structured output both AI engines ask for; mapped to a RawRead by toRawRead. */
export const ContractReadSchema = z.object({
  title: Field,
  issuer: Field,
  reward: Field,
  maxBoxSize: Field,
  objectives: z.array(
    z.object({
      commodity: Field,
      scu: Field,
      pickups: z.array(z.object({ location: Field, scu: Field })),
      destination: Field
    })
  )
})
export type ContractRead = z.infer<typeof ContractReadSchema>

const SYSTEM = `You transcribe a cropped screenshot of a Star Citizen mobiGlas contract screen (a cargo hauling contract) into fields.

Rules:
- Report only what is visible in the image. Never guess, infer or complete a value: if a field is missing, cut off, blurry or ambiguous, its text is null.
- Copy numbers exactly as printed, with their separators and units (for example "184,250" or "0/64 SCU"); do not convert, round or add them up.
- title: the contract title. issuer: who offers the contract. reward: the reward amount. maxBoxSize: the maximum container size, in SCU.
- objectives: one entry per cargo objective, in screen order: commodity, scu (the quantity as printed), pickups, and destination (where it is delivered). A part an objective does not show is null.
- pickups: one entry per place the contract says to collect that cargo ("Collect X from A", "Collect X from B": two entries), in screen order, each with its location and scu. The amount to collect at one place is usually not shown: its scu is then null, which is expected. An objective with no pickup shown has an empty list.
- confidence: from 0 to 1, how sure you are that the text is exactly what is printed. Use a low value for anything partly legible.
- The lists of known location and commodity names help you recognize names that are on screen. Use a name from a list only when that name is visible in the image; never fill a field from a list alone.`

const MAX_NAME_LENGTH = 80
/** characters per hint list; the reference data needs about 4,000 today */
const MAX_LIST_CHARS = 8000

/** Names trimmed, de-duplicated (ignoring case) and cut off at the size budget. */
function hintList(names: string[]): string {
  const seen = new Set<string>()
  const out: string[] = []
  let size = 0
  for (const raw of names) {
    const name = raw.trim()
    const key = name.toLowerCase()
    if (name === '' || name.length > MAX_NAME_LENGTH || seen.has(key)) continue
    if (size + name.length + 2 > MAX_LIST_CHARS) break
    seen.add(key)
    out.push(name)
    size += name.length + 2
  }
  return out.length > 0 ? out.join('; ') : '(none)'
}

/** The instructions (system) and the text that follows the image in the user turn. */
export function buildPrompt(hints: { locations: string[]; commodities: string[] }): { system: string; text: string } {
  const text = [
    `Known locations: ${hintList(hints.locations)}`,
    `Known commodities: ${hintList(hints.commodities)}`,
    'Transcribe the contract in the image.'
  ].join('\n\n')
  return { system: SYSTEM, text }
}

const clampConfidence = (n: number): number => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0)

/** Maps the model's answer to a RawRead: texts unchanged (nulls stay null), confidence keyed by field path. */
export function toRawRead(read: ContractRead): RawRead {
  const confidence: Record<string, number> = {}
  const take = (key: string, field: { text: string | null; confidence: number }): string | null => {
    confidence[key] = clampConfidence(field.confidence)
    return field.text
  }
  return {
    title: take('title', read.title),
    issuer: take('issuer', read.issuer),
    reward: take('reward', read.reward),
    maxBoxSize: take('maxBoxSize', read.maxBoxSize),
    objectives: read.objectives.map((o, i) => ({
      commodity: take(`objectives.${i}.commodity`, o.commodity),
      scu: take(`objectives.${i}.scu`, o.scu),
      pickup: null,
      pickups: o.pickups.map((p, j) => ({
        location: take(`objectives.${i}.pickups.${j}.location`, p.location),
        scu: take(`objectives.${i}.pickups.${j}.scu`, p.scu)
      })),
      destination: take(`objectives.${i}.destination`, o.destination)
    })),
    confidence
  }
}
