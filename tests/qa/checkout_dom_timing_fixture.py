from playwright.sync_api import sync_playwright, TimeoutError
import json
from pathlib import Path

# A deliberately synthetic browser fixture. All network requests are intercepted.
# This is not the GDP React app, Stripe, or a live checkout.
HTML='''<!doctype html><html lang="en"><body><main><h1>CHECKOUT</h1><p>Step 1 of 2 · Information & delivery</p><button id="continue">Continue to payment</button></main><script>
const missing = __MISSING__;
document.querySelector('#continue').onclick = () => {
 if (missing) return;
 setTimeout(() => { document.querySelector('main').innerHTML = '<h1>CHECKOUT</h1><p>Step 2 of 2 · Payment &amp; review</p><section>Secure payment</section><label><input type="checkbox">I agree to the terms</label><button disabled>Pay · $37.10</button>'; }, 550);
};
</script></body></html>'''
results=[]
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
 for name,viewport in [('desktop',{'width':1440,'height':1000}),('mobile',{'width':360,'height':800})]:
  context=browser.new_context(viewport=viewport)
  network=[]
  def handle(route):
   request=route.request
   network.append({'url':request.url,'method':request.method})
   route.abort()
  context.route('**/*',handle)
  page=context.new_page()
  page.set_content(HTML.replace('__MISSING__', 'false'))
  page.get_by_role('button',name='Continue to payment').click()
  heading=page.get_by_text('Step 2 of 2 · Payment & review',exact=True).first
  assert heading.count()==0, 'Fixture must reproduce old immediate-count race'
  heading.wait_for(state='visible',timeout=15000)
  page.get_by_text('Secure payment',exact=True).first.wait_for(state='visible',timeout=15000)
  assert not page.get_by_role('checkbox').is_checked()
  assert page.get_by_role('button',name='Pay · $37.10').is_disabled()
  results.append({'viewport':name,'old_immediate_count':'FAIL as expected','new_visibility_wait':'PASS','terms_unchecked':'PASS','pay_disabled':'PASS'})
  page.set_content(HTML.replace('__MISSING__', 'true'))
  page.get_by_role('button',name='Continue to payment').click()
  try:
   page.get_by_text('Step 2 of 2 · Payment & review',exact=True).first.wait_for(state='visible',timeout=1200)
   raise AssertionError('Missing payment step was accepted')
  except TimeoutError: results[-1]['missing_payment_step_fails_closed']='PASS'
  assert not network
  results[-1]['external_network_or_mutation']='NONE'
  context.close()
 browser.close()
report={'scope':'synthetic Chromium DOM render timing fixture only; no actual route navigation, GDP app or Stripe network','results':results}
Path(__file__).with_name('checkout_timing_report.json').write_text(json.dumps(report,indent=2))
print(json.dumps(report,indent=2))
