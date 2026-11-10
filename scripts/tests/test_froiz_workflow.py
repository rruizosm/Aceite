"""Regression checks for duplicate generation and premature visual acceptance."""
import hashlib
import json
import runpy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


class FroizWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.batch = Path(self.temp.name)
        with patch.dict('os.environ', {'FROIZ_BATCH_DIR': 'assets/product-cutouts/froiz-20261107-imagegen-400-03'}):
            self.helpers = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'froiz-imagegen-batch.py'))
        self.helpers['review'].__globals__['BATCH'] = self.batch
        (self.batch / 'receipts').mkdir()
        (self.batch / 'sources').mkdir()
        (self.batch / 'alpha-cleanup-required.json').write_text('{}')

    def test_visual_acceptance_waits_for_saved_cleanup(self):
        receipt = self.batch / 'receipts/123.json'
        receipt.write_text(json.dumps({'valid_alpha': True, 'visual_review_accepted': False}))
        before = receipt.read_bytes()
        with self.assertRaisesRegex(ValueError, 'Wait for authorized alpha cleanup'):
            self.helpers['review']('123', 'Visual identity looks correct', True)
        self.assertEqual(before, receipt.read_bytes())
        data = json.loads(before)
        data['postprocessing'] = {'report_file': 'alpha-cleanup/123.json'}
        receipt.write_text(json.dumps(data))
        self.helpers['review']('123', 'Final processed master compared with source', True)
        self.assertTrue(json.loads(receipt.read_text())['visual_review_accepted'])

    def test_second_session_cannot_claim_same_product(self):
        source = self.batch / 'sources/123.webp'
        source.write_bytes(b'fixture source bytes')
        (self.batch / 'manifest.json').write_text(json.dumps({'products': [
            {'id': '123', 'source_sha256_at_audit': hashlib.sha256(source.read_bytes()).hexdigest()}]}))
        self.helpers['claim_job']('123')
        claim = self.batch / 'claims/123.json'
        before = claim.read_bytes()
        with self.assertRaises(FileExistsError):
            self.helpers['claim_job']('123')
        self.assertEqual(before, claim.read_bytes())
        (self.batch / 'receipts/123.json').write_text('{}')
        with self.assertRaisesRegex(ValueError, 'already recorded'):
            self.helpers['claim_job']('123')


if __name__ == '__main__':
    unittest.main()
