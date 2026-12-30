"""Completes a site visit in a test database without waiting for the scheduled time."""
import time


def finish_visit(post, d, worker, text='Address and tools checked'):
    post(f'verify/{worker}', {'action': 'Visit', 'text': str(int(time.time()) + 3600)})
    for table, query in ((d.workers, {'_id': worker}), (d.verification_requests, {'worker': worker, 'kind': 'application'})):
        table.update_one(query, {'$set': {'visit': int(time.time()) - 60}})
    post(f'verify/{worker}', {'action': 'Observation', 'text': text})
