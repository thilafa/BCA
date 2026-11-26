// Hand-written OCR line sets shaped like a cropped mobiGlas contract screen (one detected text box per entry).
import type { OcrLine } from '../../../src/main/reader/paddleParse'

const H = 24

/** a detected text line: left edge `x`, top `y`, an approximate width from the text length */
export const line = (text: string, y: number, x = 40, confidence = 0.97, w = text.length * 11): OcrLine => ({
  text,
  confidence,
  box: { x, y, w, h: H }
})

/** Labels with their values in a second column; one objective. */
export const CLEAN_SINGLE: OcrLine[] = [
  line('Covalex Shipping: Local Delivery', 20),
  line('Contracted By', 64),
  line('Covalex Independent Contractors', 64, 300),
  line('Reward', 104),
  line('184,250 aUEC', 104, 300),
  line('Max Container Size', 144),
  line('16 SCU', 144, 300),
  line('Details', 196),
  line('Covalex needs a quick delivery of agricultural cargo.', 226),
  line('Primary Objectives', 300),
  line('Collect Agricium from Baijini Point', 334),
  line('Deliver 0/64 SCU of Agricium to Seraphim Station', 368)
]

/** Values inline or below their label, bullets, a wrapped destination and two objectives. */
export const MULTI_WRAPPED: OcrLine[] = [
  line('Senior | Medium Haul | from Everus Harbor', 20),
  line('Contracted By: Red Wind Linehaul', 64),
  line('REWARD', 104),
  line('¤ 325,250', 132),
  line('Maximum Box Size: 8 SCU', 176),
  line('PRIMARY OBJECTIVES', 228),
  line('• Collect Hydrogen Fuel from Everus Harbor', 262),
  line('• Deliver 0/58 SCU of Hydrogen Fuel to HUR-L1 Green Glade', 296),
  line('Station', 324, 58),
  line('• Collect Quantum Fuel from Everus Harbor', 362),
  line('• Deliver 12/121 SCU of Quantum Fuel to Port Tressler.', 396)
]

/**
 * OCR noise: lines out of order, a misread label ("Rewerd"), a misread separator ("0I64"), a label without a
 * value, a line split into two boxes on one row, low confidence on the title, UI chrome around the panel.
 */
export const NOISY: OcrLine[] = [
  line('Deliver 0I64 SCU of Agricium to Seraphim Statlon', 368, 40, 0.88),
  line('Bounty Hunter Wanted: Hauler', 20, 40, 0.62),
  line('Rewerd', 104, 40, 0.9),
  line('184.250', 104, 300, 0.93),
  line('Max Container Size', 144),
  line('Primary Objectives', 300),
  line('Collect Agricium', 334, 40, 0.95, 176),
  line('from Baijini Point', 334, 236, 0.91, 198),
  line('Deliver 0/32 SCU of Scrap to Port Olisar', 402, 40, 0.9),
  line('ACCEPT OFFER', 470, 40, 0.99)
]

/** The mobiGlas objective list: commodity on one line, "<destination>: <done>/<total> SCU" on the next. */
export const PANEL_LIST: OcrLine[] = [
  line('Covalex Shipping: Interstellar Run', 20),
  line('Reward 52,500 aUEC', 64),
  line('Delivery Locations', 120),
  line('Medical Supplies', 154),
  line('Port Tressler: 0/24 SCU', 182, 58),
  line('Scrap', 220),
  line('Everus Harbor: 4/16 SCU', 248, 58)
]
