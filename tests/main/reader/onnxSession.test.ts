import { describe, expect, it, vi } from 'vitest'

const ort = vi.hoisted(() => {
  class Tensor {
    constructor(
      readonly type: string,
      readonly data: Float32Array,
      readonly dims: number[]
    ) {}
  }
  const session = {
    inputNames: ['x'],
    outputNames: ['y'],
    run: async (feeds: Record<string, Tensor>) => ({ y: { data: feeds['x']!.data, dims: feeds['x']!.dims } })
  }
  return { Tensor, InferenceSession: { create: vi.fn(async () => session) } }
})
vi.mock('onnxruntime-node', () => ort)

import { OCR_SESSION_OPTIONS, onnxModel } from '../../../src/main/reader/paddle'

describe('onnxModel', () => {
  it('opens the session with the memory-limiting options and runs its single input and output', async () => {
    const model = await onnxModel('det.onnx')
    expect(ort.InferenceSession.create).toHaveBeenCalledWith('det.onnx', OCR_SESSION_OPTIONS)
    const out = await model.run(new Float32Array([1, 2]), [1, 2])
    expect(Array.from(out.data)).toEqual([1, 2])
    expect(out.dims).toEqual([1, 2])
  })

  it('limits memory: no CPU memory arena and no memory pattern, errors-only logging', () => {
    expect(OCR_SESSION_OPTIONS).toEqual({ logSeverityLevel: 3, enableCpuMemArena: false, enableMemPattern: false })
  })
})
