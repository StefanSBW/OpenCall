const draw = connected => {
  document.getElementById('status').textContent = connected ? 'Forbundet til OpenCall' : 'Ikke forbundet'
  document.getElementById('help').textContent = connected
    ? 'Start en film her i browseren, og tryk "Se sammen" i jeres opkald i OpenCall.'
    : 'Vær med i et opkald i OpenCall, og åbn for eksempel Netflix her i browseren.'
}
chrome.storage.session.get('connected').then(({connected}) => draw(connected))
chrome.storage.onChanged.addListener(({connected}) => connected && draw(connected.newValue))
