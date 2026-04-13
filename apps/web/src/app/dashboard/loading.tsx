export default function DashboardLoading() {
  return (
    <div className="min-h-screen bg-gray-950 p-8">
      <div className="max-w-7xl mx-auto">
        {/* Header skeleton */}
        <div className="flex items-center justify-between mb-8">
          <div className="h-8 w-48 bg-gray-800 rounded-lg animate-pulse" />
          <div className="h-9 w-32 bg-gray-800 rounded-lg animate-pulse" />
        </div>
        {/* Project cards skeleton */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="bg-gray-900 rounded-xl p-4 border border-gray-800 animate-pulse">
              <div className="h-32 bg-gray-800 rounded-lg mb-3" />
              <div className="h-4 w-3/4 bg-gray-800 rounded mb-2" />
              <div className="h-3 w-1/2 bg-gray-800 rounded" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
