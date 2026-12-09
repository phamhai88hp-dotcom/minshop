import json, pathlib, urllib.request as u,urllib.error as e
origin="https://minshop.eng4kid.workers.dev"
data=json.loads(pathlib.Path("demo/ceramics-editorial.json").read_text())
def get(path):
    try:
        with u.urlopen(origin+path,timeout=20) as r: return r.status,r.read().decode()
    except e.HTTPError as ex: return ex.code,""
for i in range(1,4):
    code,body=get("/bai-viet")
    assert code==200 and "Câu chuyện về gốm" in body
    for article in data["articles"]:
        assert article["slug"] in body
        status,html=get("/pages/"+article["slug"])
        assert status==200 and article["title"] in html
    for model in data["models"]:
        assert get("/products/"+model["slug"])[0]==404, "Draft model exposed"
    assert "/bai-viet" in get("/sitemap.xml")[1]
    print("Editorial round",i,"PASS: index, 3 articles, sitemap, private concept products",flush=True)
