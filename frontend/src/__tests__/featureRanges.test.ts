import { describe, expect, it, vi } from 'vitest'

import { JSONFileProvider } from '@/services/dataProviders'

// The default ranged fetch of providers that hold their records, here of a JSON file
describe('DataProvider.getFeaturesInRanges', () => {
  const features = [
    { type: 'CDS', location: '[100:400](+)', qualifiers: { locus_tag: ['a'], translation: ['MKV'] } },
    { type: 'CDS', location: '[900:1200](-)', qualifiers: { locus_tag: ['b'] } },
    { type: 'PFAM_domain', location: '[150:300](+)', qualifiers: { db_xref: ['PF00109.30'] } },
    { type: 'gene', location: '[100:400](+)', qualifiers: {} }
  ]

  const provider = () => {
    const instance = new JSONFileProvider()
    const getRecordFeatures = vi.spyOn(instance, 'getRecordFeatures').mockImplementation(async (entryId: string) => {
      if (entryId !== 'file.json:rec') throw new Error(`Record not found: ${entryId}`)
      return { features }
    })
    return { instance, getRecordFeatures }
  }

  it('gives the features overlapping each range, of the asked types, without the left out qualifiers', async () => {
    const { instance, getRecordFeatures } = provider()
    const results = await instance.getFeaturesInRanges(
      [{ entryId: 'file.json:rec', start: 0, end: 500 }, { entryId: 'file.json:rec', start: 1000, end: 2000 }],
      { types: ['CDS', 'PFAM_domain'], excludeQualifiers: ['translation'] }
    )

    expect(results.map(result => result.features.map(feature => feature.location))).toEqual([
      ['[100:400](+)', '[150:300](+)'],
      ['[900:1200](-)']
    ])
    expect(results[0].features[0].qualifiers).toEqual({ locus_tag: ['a'] })
    // The record's own features are left as they are, and it is read once
    expect(features[0].qualifiers.translation).toEqual(['MKV'])
    expect(getRecordFeatures).toHaveBeenCalledOnce()
  })

  it('reports a record that is not there for its ranges only', async () => {
    const { instance } = provider()
    const results = await instance.getFeaturesInRanges([
      { entryId: 'other.json:x', start: 0, end: 10 },
      { entryId: 'file.json:rec', start: 0, end: 10 }
    ])
    expect(results[0]).toEqual({ entryId: 'other.json:x', start: 0, end: 10, features: [], error: 'Record not found: other.json:x' })
    expect(results[1].error).toBeUndefined()
  })
})
