import { describe, expect, it } from 'vitest'

import {
  DEFAULT_DOMAIN_COLOR,
  MUTED_GENE_FILL,
  buildMultiViewData,
  pfamAccession,
  rangeKey
} from '@/services/multiView'
import { canMultiSelect, multiViewItemFromHit, type MultiViewItem } from '@/services/searchNavigation'
import type { Feature, ProtoclusterSearchHit, RegionSearchHit } from '@/services/dataProviders/types'

const regionHit = (record: string, region: number, start: number | null, end: number | null): RegionSearchHit => ({
  score: 1,
  fields: {
    record,
    region,
    start,
    end,
    length: start == null || end == null ? null : end - start,
    product: ['NRPS'],
    product_category: ['NRPS'],
    output_file: `dir/${record}.json`
  }
})

const protoclusterHit = (record: string, region: number, number: number, start: number, end: number): ProtoclusterSearchHit => ({
  score: 1,
  fields: { ...regionHit(record, region, start, end).fields, protocluster_number: number }
})

const cds = (location: string, locusTag: string, kind = 'biosynthetic'): Feature => ({
  type: 'CDS',
  location,
  qualifiers: { locus_tag: [locusTag], gene_kind: [kind], product: ['some synthase'] }
})

describe('multiViewItemFromHit', () => {
  it('makes items of region and protocluster hits, with their extent and a short label', () => {
    expect(multiViewItemFromHit('region', regionHit('NC_1', 12, 1000, 5000))).toEqual({
      key: 'dir/NC_1.json:NC_1:r12',
      entryId: 'dir/NC_1.json:NC_1',
      recordId: 'NC_1',
      filename: 'dir/NC_1.json',
      label: 'NC_1 r12',
      start: 1000,
      end: 5000,
      regionId: 'region_12',
      protoclusterNumber: null
    })
    const item = multiViewItemFromHit('protocluster', protoclusterHit('NC_1', 12, 3, 2000, 4000))
    expect(item).toMatchObject({
      key: 'dir/NC_1.json:NC_1:r12 pc3',
      label: 'NC_1 r12 pc3',
      start: 2000,
      end: 4000,
      regionId: 'region_12',
      protoclusterNumber: 3
    })
  })

  it('makes none of a hit without an extent or at the record level', () => {
    expect(multiViewItemFromHit('region', regionHit('NC_1', 1, null, 10))).toBeNull()
    expect(canMultiSelect('record')).toBe(false)
    expect(canMultiSelect('region') && canMultiSelect('protocluster')).toBe(true)
  })
})

describe('buildMultiViewData', () => {
  const items = [
    multiViewItemFromHit('region', regionHit('recA', 1, 1000, 3000))!,
    multiViewItemFromHit('region', regionHit('recB', 2, 50000, 51000))!
  ]
  const features: Record<string, Feature[]> = {
    [rangeKey(items[0])]: [
      cds('[1000:1600](+)', 'a1'),
      cds('[2500:3500](-)', 'a2', 'regulatory'),
      { type: 'PFAM_domain', location: '[1100:1300](+)', qualifiers: {} }
    ]
  }
  const data = buildMultiViewData(items, (item: MultiViewItem) => features[rangeKey(item)])

  it('gives every item a track and a baseline as long as the item, in order', () => {
    expect(data.tracks).toEqual([
      { id: items[0].key, label: 'recA r1', extent: [0, 2000] },
      { id: items[1].key, label: 'recB r2', extent: [0, 1000] }
    ])
    expect(data.primitives!.map(p => [p.trackId, p.start, p.end])).toEqual([
      [items[0].key, 0, 2000],
      [items[1].key, 0, 1000]
    ])
  })

  it('shifts genes to start at 0, cuts them at the item edges and leaves out other types', () => {
    expect(data.annotations.map(a => [a.trackId, a.label, a.start, a.end, a.direction])).toEqual([
      [items[0].key, 'a1', 0, 600, 'right'],
      [items[0].key, 'a2', 1500, 2000, 'left']
    ])
    expect(data.annotations[1].classes).toEqual(['feature-cds', 'gene-type-regulatory'])
    // The tooltip tells where the gene is in its record, 1-based
    expect(data.annotations[1].tooltip).toContain('2,501–3,500 (-) in recA')
    expect(new Set(data.annotations.map(a => a.id)).size).toBe(data.annotations.length)
  })

  it('escapes feature text in the tooltip', () => {
    const [item] = items
    const unsafe = buildMultiViewData([item], () => [cds('[1000:1200](+)', '<b>x</b>')])
    expect(unsafe.annotations[0].tooltip).not.toContain('<b>x</b>')
  })

  describe('with domains', () => {
    const domain = (location: string, accession: string | null, name: string): Feature => ({
      type: 'PFAM_domain',
      location,
      qualifiers: {
        aSDomain: [name],
        ...(accession ? { db_xref: [`${accession}.20`] } : {}),
        description: ['Some <domain>'],
        locus_tag: ['a1']
      }
    })
    const withDomains = buildMultiViewData(
      [items[0]],
      () => [
        domain('[1100:1300](+)', 'PF00109', 'PKS_KS'),
        cds('[1000:1600](+)', 'a1'),
        domain('[2900:3200](-)', null, 'Unknown'),
        domain('[5000:5200](-)', 'PF00109', 'Outside')
      ],
      { mode: 'domains', pfamColors: { PF00109: '#123456' } }
    )

    it('shows the genes in grey, under their domains in the domain colours', () => {
      expect(withDomains.annotations.map(a => [a.type, a.label, a.start, a.end, a.fill])).toEqual([
        ['arrow', 'a1', 0, 600, MUTED_GENE_FILL],
        ['box', 'PKS_KS', 100, 300, '#123456'],
        ['box', 'Unknown', 1900, 2000, DEFAULT_DOMAIN_COLOR]
      ])
      // The gene kind's colour would show through the grey
      expect(withDomains.annotations[0].classes).toEqual(['feature-cds'])
      expect(withDomains.annotations[1].tooltip).toContain('(PF00109)')
      expect(withDomains.annotations[1].tooltip).not.toContain('<domain>')
    })

    it('leaves the domains out when showing genes', () => {
      const genes = buildMultiViewData([items[0]], () => [domain('[1100:1300](+)', 'PF00109', 'PKS_KS'), cds('[1000:1600](+)', 'a1')])
      expect(genes.annotations.map(a => a.label)).toEqual(['a1'])
    })
  })
})

describe('pfamAccession', () => {
  it('reads the accession without its version from the feature', () => {
    expect(pfamAccession({ type: 'PFAM_domain', location: '', qualifiers: { db_xref: ['PF00457.20'] } })).toBe('PF00457')
    expect(pfamAccession({ type: 'PFAM_domain', location: '', qualifiers: { db_xref: ['PFAM:PF00457.20'] } })).toBe('PF00457')
    expect(pfamAccession({ type: 'PFAM_domain', location: '', qualifiers: { inference: ['protein motif:PFAM:PF00550.27'] } })).toBe('PF00550')
    expect(pfamAccession({ type: 'PFAM_domain', location: '', qualifiers: {} })).toBeNull()
  })
})
