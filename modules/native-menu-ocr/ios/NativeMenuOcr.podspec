Pod::Spec.new do |s|
  s.name = 'NativeMenuOcr'
  s.version = '1.0.0'
  s.summary = 'On-device menu text recognition'
  s.description = 'Reads local menu photos with Apple Vision without uploading them.'
  s.author = '60Seconds'
  s.homepage = 'https://60secondsapp.io'
  s.platforms = { :ios => '15.1' }
  s.swift_version = '5.9'
  s.source = { :git => '' }
  s.static_framework = true
  s.source_files = '**/*.{h,m,mm,swift}'
  s.frameworks = 'Vision', 'ImageIO'
  s.dependency 'ExpoModulesCore'
end
