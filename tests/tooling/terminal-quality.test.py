import copy
from pathlib import Path
import sys
import tempfile
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'skills/terminal-strip/scripts'))
from quality_audit import verify_quality_audit, POLICY
from terminal_common import write_json
from prepare_pages import sha256_file
from PIL import Image

class QualityTests(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory(prefix='zelos-quality-');self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name)
  for n in range(2): Image.new('RGB',(12,12),(n*100,0,0)).save(self.root/f'tile{n}.png')
  self.crops={'regions':[{'tiles':[{'tile_id':f't{n}','image':f'tile{n}.png'} for n in range(2)]}]}
  def f(v,ids=[]): return {'value':v,'evidence_ids':ids,'needs_review':False}
  self.result={'terminal_strips':[{'strip_id':'X17','page':1,'rows':[{'row_id':str(i),'terminal_no':f(str(i)),'left_line':f('-8D12:3',['device']),'right_line':f('R1+ / L1+',['wire']),'function_text':f('装置电源+',['fn']),'jumper':f('7-8-9;PE',['link']),'needs_review':False} for i in (7,8,9)]}], 'evidence':[{'evidence_id':i,'page':1,'kind':'linework' if i=='link' else 'text_box'} for i in ('link','device','wire','fn')]}
  write_json(self.root/'terminal-result.json',self.result)
  self.hashes=[sha256_file(self.root/f'tile{n}.png') for n in range(2)]
  self.audit={'schema_version':POLICY,'result_json_sha256':sha256_file(self.root/'terminal-result.json'),'views':[{'tile_id':f't{n}','image_sha256':self.hashes[n],'status':'reviewed'} for n in range(2)],'rows':[{'strip_id':'X17','row_id':str(i),'jumper_state':'present','fields':[{'role':'device_terminal','value':'-8D12:3','evidence_ids':['device']},{'role':'external_wire','value':'R1+ / L1+','evidence_ids':['wire']},{'role':'function','value':'装置电源+','evidence_ids':['fn']}]} for i in (7,8,9)],'jumper_groups':[{'strip_id':'X17','row_ids':['7','8','9'],'grounded':True,'evidence_ids':['link']}]}
 def verify(self,hashes=None):
  write_json(self.root/'recognition-audit.json',self.audit)
  return verify_quality_audit(self.root,self.result,self.crops,lambda name:self.root/name,required=True,visual_hashes=self.hashes if hashes is None else hashes)
 def test_complete_audit_preserves_all_fields_and_group_members(self):
  errors,warnings,report=self.verify();self.assertEqual(errors,[]);self.assertEqual(report['hostViewedTiles'],2);self.assertEqual(report['auditedRows'],3)
 def test_local_check_reports_host_receipts_as_pending(self):
  write_json(self.root/'recognition-audit.json',self.audit)
  errors,_,report=verify_quality_audit(self.root,self.result,self.crops,lambda name:self.root/name,required=True)
  self.assertEqual(errors,[]);self.assertIsNone(report['hostViewedTiles']);self.assertFalse(report['hostReceiptsChecked'])
  errors,_,report=self.verify([])
  self.assertTrue(errors);self.assertEqual(report['hostViewedTiles'],0);self.assertTrue(report['hostReceiptsChecked'])
 def test_pdf_x17_graphical_jumper_omission_is_rejected(self):
  for row in self.result['terminal_strips'][0]['rows']: row['jumper']['value']=None
  self.assertIn('连接片各成员',str(self.verify()[0]))
 def test_group_written_only_on_first_row_is_rejected(self):
  self.result['terminal_strips'][0]['rows'][1]['jumper']['value']=None
  self.assertIn('连接片各成员',str(self.verify()[0]))
 def test_unnumbered_member_preserves_whole_group_for_review(self):
  rows=self.result['terminal_strips'][0]['rows'];rows[0]['terminal_no']['value']=None
  self.assertIn('端点编号待确认',str(self.verify()[0]))
  self.audit['jumper_groups'][0].update(needs_review=True,review_reason='首个端子未印编号，连接杆和圆圈可见')
  for row,observed in zip(rows,self.audit['rows']):
   row['jumper'].update(value=None,needs_review=True);row['needs_review']=True;observed['jumper_state']='uncertain'
  errors,warnings,report=self.verify();self.assertEqual(errors,[]);self.assertTrue(warnings);self.assertEqual(report['jumperGroups'],1)
  rows[1]['jumper']['value']='8-9;PE'
  self.assertIn('连接片各成员',str(self.verify()[0]))
  rows[1]['jumper']['value']=None;self.audit['rows'][1]['jumper_state']='present'
  self.assertIn('尚缺组端点',str(self.verify()[0]))
 def test_rotated_function_and_omitted_external_wire_are_rejected(self):
  row=self.result['terminal_strips'][0]['rows'][0];row['left_line']['value']='装置电源+';row['right_line']['value']='-8D12:3';row['function_text']['value']=None
  errors=str(self.verify()[0]);self.assertIn('external_wire',errors);self.assertIn('function',errors);self.assertIn('device_terminal',errors)
 def test_unseen_and_pending_tiles_are_rejected(self):
  self.assertIn('缺少宿主图片查看回执',str(self.verify([])[0]))
  self.audit['views'][1]['status']='pending';self.assertIn('视觉核对待完成',str(self.verify()[0]))
 def test_missing_duplicate_and_stale_records_are_rejected(self):
  self.audit['views'].pop();self.audit['rows'][1]=copy.deepcopy(self.audit['rows'][0]);self.audit['result_json_sha256']='0'*64
  errors=str(self.verify()[0]);self.assertIn('tile 集合',errors);self.assertIn('逐行核对记录',errors);self.assertIn('最终 JSON 版本',errors)
 def test_audit_is_required_for_new_policy(self):
  errors,_,_=verify_quality_audit(self.root,self.result,self.crops,lambda name:self.root/name,required=True)
  self.assertIn('缺少 recognition-audit',str(errors))
if __name__=='__main__': unittest.main()
