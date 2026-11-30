"""Coverage-only MILP reference model for the CCTV cycle planner.
Input JSON: days (int), blocks [{prev, previous, anchor, options:[{site,phase,masks}]}].
Each block also has days (one-based integer dates); masks encode service segments
07–15, 15–19, 19–23, 23–07 as bits 1,2,4,8. Site is integer 1..4.
This diagnostic does not generate dates, change records, optimize remuneration,
nor certify the complete roster. Only the given candidate options are considered.
"""
import json
import sys
import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import lil_matrix, csr_matrix, vstack

DUR = (8, 4, 4, 8)


def solve(data, time_limit=60):
    days, blocks = data['days'], data['blocks']
    if not isinstance(days, int) or days < 1 or not blocks:
        raise ValueError('A nonempty planning horizon and cycle list are required')
    options = []
    for bi, block in enumerate(blocks):
        ds = block['days']
        if not ds or sorted(set(ds)) != ds or not all(1 <= d <= days for d in ds):
            raise ValueError(f'Invalid days in block {bi}')
        if not block['options']:
            raise ValueError(f'No feasible alternatives in block {bi}')
        prev = block.get('prev')
        if prev is not None and not 0 <= prev < bi:
            raise ValueError(f'Invalid previous block in {bi}')
        for oi, o in enumerate(block['options']):
            if o['site'] not in (1, 2, 3, 4) or o['phase'] not in (0, 1, 2):
                raise ValueError(f'Invalid site or phase in block {bi}')
            if len(o['masks']) != len(ds) or any(m not in (0, 1, 3, 6, 8, 12) for m in o['masks']):
                raise ValueError(f'Invalid service mask in block {bi}')
            options.append((bi, oi, o))
    n = len(options)
    m = n + days * 16
    rows, lower, upper = [], [], []
    def add(row, lo, hi):
        rows.append(row); lower.append(lo); upper.append(hi)
    for bi, b in enumerate(blocks):
        add({j: 1 for j, (i, _, o) in enumerate(options) if i == bi}, 1, 1)
        if b.get('previous') == 2 and not b.get('anchor'):
            add({j: 1 for j, (i, _, o) in enumerate(options) if i == bi and o['phase'] == 2}, 0, 0)
        if b.get('prev') is not None:
            add({j: 1 for j, (i, _, o) in enumerate(options) if i in (bi, b['prev']) and o['phase'] == 2}, 0, 1)
    def index(d, s, z):
        return n + ((d-1)*4+s-1)*4+z
    for d in range(1, days+1):
        for s in range(1, 5):
            for z in range(4):
                row = {index(d,s,z): 1}
                for j,(i,_,o) in enumerate(options):
                    if o['site'] != s or d not in blocks[i]['days']:
                        continue
                    if o['masks'][blocks[i]['days'].index(d)] & (1<<z):
                        row[j] = -1
                add(row, -np.inf, 0)
    A = lil_matrix((len(rows), m))
    for i, row in enumerate(rows):
        for j,v in row.items(): A[i,j] = v
    A = A.tocsr()
    integrality = np.r_[np.ones(n), np.zeros(m-n)]
    stages=[]
    # Exact lexicographic objective: TPP1 > TPP2 > TPP3 > TPP4.
    for site in range(1,5):
        c = np.zeros(m)
        for d in range(1,days+1):
            for z,h in enumerate(DUR): c[index(d,site,z)] = -h
        r = milp(c, integrality=integrality, bounds=Bounds(0,1),
                 constraints=LinearConstraint(A, lower, upper),
                 options={'time_limit': time_limit, 'mip_rel_gap': 0.0})
        if r.status != 0:
            return {'status':'NOT_CERTIFIED','site':site,'message':r.message,'completed_stages':stages}
        covered = round(-r.fun)
        stages.append({'site':site,'covered':covered,'gap':24*days-covered})
        A=vstack([A,csr_matrix(c.reshape(1,-1))],format='csr')
        lower.append(-covered); upper.append(-covered)
    selected=[]
    masks=np.zeros((days,4),dtype=int)
    for j,(i,oi,o) in enumerate(options):
        if r.x[j] > .5:
            selected.append({'block':i,'option':oi})
            for d,mask in zip(blocks[i]['days'],o['masks']): masks[d-1,o['site']-1] |= mask
    assert len(selected)==len(blocks)
    gaps=[[24-sum(h for z,h in enumerate(DUR) if mask&(1<<z)) for mask in day] for day in masks]
    assert [sum(row[s] for row in gaps) for s in range(4)]==[x['gap'] for x in stages]
    return {'status':'COVERAGE_OPTIMAL_WITHIN_CANDIDATES','stages':stages,'selected':selected,'daily_gaps':gaps}


def self_test():
    blocks=[{'days':[1], 'options':[{'site':s,'phase':f,'masks':[mask]} for s in range(1,5)]} for f,mask in [(0,3),(2,12)]*3]
    a=solve({'days':1,'blocks':blocks}); assert a['status']=='COVERAGE_OPTIMAL_WITHIN_CANDIDATES'
    assert [x['gap'] for x in a['stages']]==[0,0,0,24]
    b=solve({'days':1,'blocks':blocks[:2]}); assert [x['gap'] for x in b['stages']]==[0,24,24,24]
    # A night-only next block cannot follow a night-only previous block.
    x=[{'days':[1],'options':[{'site':1,'phase':2,'masks':[12]}]}, {'days':[2],'prev':0,'options':[{'site':1,'phase':2,'masks':[12]}]}]
    assert solve({'days':2,'blocks':x})['status']=='NOT_CERTIFIED'
    print('PASS: priority, coverage, infeasible consecutive nights')

if __name__=='__main__':
    if len(sys.argv)>1 and sys.argv[1]=='--self-test': self_test()
    else: print(json.dumps(solve(json.load(sys.stdin)),ensure_ascii=False))
