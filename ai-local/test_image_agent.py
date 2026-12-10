import io,tempfile,unittest,json
from pathlib import Path
from PIL import Image,ImageDraw
from image_agent import process,create_web,vision_review,VISION_FIELDS
class AgentTests(unittest.TestCase):
    def sample(self,path):
        im=Image.new('RGB',(2000,1400),'white');d=ImageDraw.Draw(im)
        for i in range(0,2000,32):d.rectangle((i,100,i+15,1300),fill=(20,80,120))
        im.save(path,'JPEG',quality=95)
    def test_derivative_and_original_unchanged(self):
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp)/'original.jpg';self.sample(p);before=p.read_bytes()
            def ask(_):return {'message':{'content':json.dumps({**{k:True for k in VISION_FIELDS},'notes':'fixture'})}}
            data,report=process(p,'image/jpeg','mock:vision',ask)
            self.assertEqual(p.read_bytes(),before)
            self.assertLessEqual(len(data),1024*1024)
            self.assertEqual(report['vision_status'],'passed')
            self.assertTrue(report['technical_pass'])
            with Image.open(io.BytesIO(data)) as im:
                self.assertLessEqual(max(im.size),1600);self.assertAlmostEqual(im.width/im.height,2000/1400,places=2)
    def test_low_resolution_fails(self):
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp)/'tiny.png';Image.new('RGB',(80,80),'white').save(p)
            _,r=process(p,'image/png','mock:vision')
            self.assertFalse(r['technical_pass']);self.assertEqual(r['vision_status'],'flagged')
    def test_vision_fails_closed(self):
        im=Image.new('RGB',(100,100))
        self.assertEqual(vision_review(im,im,None)['vision_status'],'unavailable')
        self.assertEqual(vision_review(im,im,'mock',lambda _: {'message':{'content':'{}'}})['vision_status'],'unavailable')
        self.assertEqual(vision_review(im,im,'mock',lambda _: {'message':{'content':json.dumps({k:False for k in VISION_FIELDS})}})['vision_status'],'flagged')
if __name__=='__main__':unittest.main()
